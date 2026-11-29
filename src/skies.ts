// The panoramas a table can show (panorama.ts): the presets (public/skies, files that arrive after
// the table is up) and the table's own (`pano:<id>`, table-wide, pictures as blobs). No DOM, no
// three.js: the session asks this what a board's `at:world` means and where its picture is.
import { PANO_BYTES, THUMB_BYTES, TILE_BYTES, TABLE, isPanoId, loadPanoramas, panoKey, parsePanorama, presetUrl, readOwnPanos, type Panorama } from './panorama';
import type { BlobRef } from './blob';

export interface SkiesHost {
  store: { get<T = unknown>(key: string): T | null; set(key: string, value: unknown): void; keys(prefix: string): Iterable<string> };
  blobs: { put(data: Uint8Array, mime: string): Promise<BlobRef>; objectUrl(ref: unknown): Promise<string> };
  /** A picture of the table's own has arrived: draw again. */
  changed(): void;
}

export class Skies {
  presets: Panorama[] = [];
  /** Pictures of the table's own, fetched and decrypted, by blob hash. */
  private urls = new Map<string, string>();
  private asked = new Set<string>();

  constructor(private host: SkiesHost, readonly dir = './skies') {}

  load(): Promise<void> { return loadPanoramas(this.dir).then((list) => { this.presets = list; }); }

  /** The table's own, as the store has them now. */
  own(): Panorama[] {
    const s = this.host.store;
    return [...readOwnPanos([...s.keys('pano:')].map((k) => [k, s.get(k)] as [string, unknown])).values()];
  }
  all(): Panorama[] { return [...this.presets, ...this.own()]; }
  get(id: string): Panorama | null {
    if (!isPanoId(id) || id === TABLE) return null;
    return this.presets.find((p) => p.id === id) ?? (parsePanorama(this.host.store.get(panoKey(id))) ?? null);
  }
  readonly known = (id: string): boolean => !!this.get(id);

  /** Where a panorama's picture can be read from now; null while a picture of the table's own is still on its way. */
  url(p: Panorama, small = false): string | null {
    if (p.file) return presetUrl(this.dir, p.file, small);
    return this.blob(p.ref);
  }
  /** Where its ground tile is (null: it has none, or it is on its way). */
  tile(p: Panorama): string | null {
    if (p.file) return p.tile ? presetUrl(this.dir, p.tile) : null;
    return this.blob(p.tileRef);
  }
  thumb(p: Panorama): string | null {
    if (p.file) return p.thumb ? presetUrl(this.dir, p.thumb) : presetUrl(this.dir, p.file, true);
    return this.blob(p.thumbRef ?? p.ref);
  }
  private blob(ref: BlobRef | undefined): string | null {
    if (!ref) return null;
    const got = this.urls.get(ref.h);
    if (got) return got;
    if (!this.asked.has(ref.h)) {
      this.asked.add(ref.h);
      this.host.blobs.objectUrl(ref).then((u) => { this.urls.set(ref.h, u); this.host.changed(); }, () => this.asked.delete(ref.h));
    }
    return null;
  }

  /** Keep a panorama of the table's own: its picture and thumbnail as files, the rest in the store. */
  async save(p: Omit<Panorama, 'file' | 'thumb' | 'tile' | 'ref' | 'thumbRef' | 'tileRef'>, files: { picture: Uint8Array; thumb: Uint8Array; tile?: Uint8Array }, mime = 'image/webp'): Promise<Panorama> {
    const { picture, thumb, tile } = files;
    if (picture.length > PANO_BYTES || thumb.length > THUMB_BYTES || (tile && tile.length > TILE_BYTES)) throw new Error('too big');
    const [ref, thumbRef, tileRef] = await Promise.all([this.host.blobs.put(picture, mime), this.host.blobs.put(thumb, mime), tile ? this.host.blobs.put(tile, mime) : undefined]);
    const entry = parsePanorama({ ...p, ref, thumbRef, ...(tileRef && { tileRef }) });
    if (!entry) throw new Error('not a panorama');
    this.host.store.set(panoKey(entry.id), entry);
    return entry;
  }
  /** Change how one of the table's own sits (turn, height, brightness, light, sun, name): the picture stays. */
  update(p: Panorama): void {
    const entry = parsePanorama(p);
    if (entry && !entry.file) this.host.store.set(panoKey(entry.id), entry);
  }
  remove(id: string): void { this.host.store.set(panoKey(id), null); }
}
