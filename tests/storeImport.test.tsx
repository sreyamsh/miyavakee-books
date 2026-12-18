import { beforeEach, describe, expect, it } from 'vitest';
import { BackupError, BACKUP_SCHEMA } from '../src/state/backup';
import { call, freshIndexedDB, importOf, makeEnv, mountReady, purchaseOf, SEED } from './helpers/storeHarness';

beforeEach(() => freshIndexedDB());

describe('applyImport: library', () => {
  it('merge adds new books, fills blanks / raises copy counts, skips duplicates and counts everything', async () => {
    const { result } = await mountReady(makeEnv());
    const summary = await call(() =>
      result.current.applyImport(
        importOf(
          'library',
          [
            { id: 'owned:csv:1', title: 'nene buddigane unta', author: 'siri mallika', publisher: 'Manchi pusthakam', copyCount: 2, ageGroups: ['B'] },
            { id: 'owned:csv:2', title: 'Brand New Book', author: 'Someone' },
            { id: 'owned:csv:3', title: 'brand new book', author: 'someone' }, // same as the row above
            { id: 'owned:csv:4', title: 'The Circus Ship', author: '' }, // already owned (2 copies), nothing to add
            { title: '  ' }, // no title
          ],
          { skipped: 2, warnings: ['row 9 ignored'] },
        ),
        'merge',
      ),
    );
    expect(summary).toEqual({ added: 1, updated: 1, skipped: 2 + 1 + 1 + 1, warnings: ['row 9 ignored'] });

    const api = result.current;
    expect(api.byId.get('owned:telugu:1')).toMatchObject({ publisher: 'Manchi pusthakam', copyCount: 2, title: 'Nene Buddigane Unta' });
    expect(api.byId.get('owned:csv:2')).toMatchObject({ title: 'Brand New Book', source: 'owned', author: 'Someone' });
    expect(api.byId.has('owned:csv:3')).toBe(false);
    expect(api.stats.owned).toBe(4);

    // importing the same file again changes nothing at all
    const before = api.records;
    const again = await call(() => api.applyImport(importOf('library', [{ id: 'owned:csv:1', title: 'nene buddigane unta', author: 'siri mallika', publisher: 'Manchi pusthakam', copyCount: 2 }, { id: 'owned:csv:2', title: 'Brand New Book', author: 'Someone' }]), 'merge'));
    expect(again).toMatchObject({ added: 0, updated: 0, skipped: 2 });
    expect(result.current.records).toBe(before);
  });

  it('merge updates a user-added book through its own record and persists after a reload', async () => {
    const env = makeEnv();
    const first = await mountReady(env);
    const mine = await call(() => first.result.current.addLibraryBook({ title: 'My Book', author: 'Me' }));
    const summary = await call(() =>
      first.result.current.applyImport(importOf('library', [{ title: 'my book', author: 'me', publisher: 'Pub', copyCount: 3 }]), 'merge'),
    );
    expect(summary).toMatchObject({ added: 0, updated: 1 });
    expect(first.result.current.byId.get(mine.id)).toMatchObject({ publisher: 'Pub', copyCount: 3 });
    first.unmount();

    const second = await mountReady(env);
    expect(second.result.current.byId.get(mine.id)).toMatchObject({ publisher: 'Pub', copyCount: 3 });
  });

  it('merge gives colliding or foreign ids a fresh id', async () => {
    const { result } = await mountReady(makeEnv());
    await call(() =>
      result.current.applyImport(
        importOf('library', [
          { id: 'owned:telugu:1', title: 'Collides With Seed Id' },
          { id: 'wishlist:1', title: 'Wrong Prefix' },
          { id: 'owned:csv:9', title: 'Fine' },
        ]),
        'merge',
      ),
    );
    const ids = result.current.records.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(result.current.byId.get('owned:telugu:1')?.title).toBe('Nene Buddigane Unta');
    expect(result.current.byId.get('owned:csv:9')?.title).toBe('Fine');
    expect(result.current.records.find((r) => r.title === 'Wrong Prefix')?.id).toMatch(/^owned:user:/);
  });

  it('replace hides the whole seed library, keeps the wishlist and persists', async () => {
    const env = makeEnv();
    const first = await mountReady(env);
    await call(() => first.result.current.addLibraryBook({ title: 'Mine' }));
    await call(() => first.result.current.updateLibraryBook('owned:telugu:1', { note: 'edited' }));
    const summary = await call(() =>
      first.result.current.applyImport(
        importOf('library', [{ id: 'owned:csv:1', title: 'Only Book' }, { id: 'owned:csv:2', title: 'Second Book' }, { title: '' }], { skipped: 1 }),
        'replace',
      ),
    );
    expect(summary).toEqual({ added: 2, updated: 0, skipped: 2, warnings: ['1 book you added in the app was replaced.'] });
    const owned = () => first.result.current.records.filter((r) => r.source === 'owned').map((r) => r.id);
    expect(owned()).toEqual(['owned:csv:1', 'owned:csv:2']);
    expect(first.result.current.stats).toMatchObject({ owned: 2, wishlist: 4 });
    expect(first.result.current.byId.get('wishlist:2')?.ownedMatches).toEqual([]); // its owned twin is gone
    await call(() => first.result.current.updateLibraryBook('owned:csv:1', { copyCount: 3 }));
    first.unmount();

    const second = await mountReady(env);
    expect(second.result.current.records.filter((r) => r.source === 'owned').map((r) => r.id)).toEqual(['owned:csv:1', 'owned:csv:2']);
    expect(second.result.current.byId.get('owned:csv:1')?.copyCount).toBe(3);
    expect(second.result.current.stats.wishlist).toBe(4);
  });

  it('replace with nothing usable is refused and changes nothing', async () => {
    const { result } = await mountReady(makeEnv());
    const before = result.current.records;
    await expect(call(() => result.current.applyImport(importOf('library', [{ title: '' }, { title: '   ' }]), 'replace'))).rejects.toThrow(/nothing was replaced/i);
    expect(result.current.records).toBe(before);
  });

  it('replace gives duplicate ids inside the file distinct ids', async () => {
    const { result } = await mountReady(makeEnv());
    await call(() => result.current.applyImport(importOf('library', [{ id: 'owned:csv:1', title: 'One' }, { id: 'owned:csv:1', title: 'Two' }]), 'replace'));
    const owned = result.current.records.filter((r) => r.source === 'owned');
    expect(owned.map((r) => r.title)).toEqual(['One', 'Two']);
    expect(new Set(owned.map((r) => r.id)).size).toBe(2);
  });
});

describe('applyImport: wishlist', () => {
  it('merge adds new wishlist rows with their exact library overlap and never duplicates', async () => {
    const { result } = await mountReady(makeEnv());
    const summary = await call(() =>
      result.current.applyImport(
        importOf('wishlist', [
          { title: 'habber jabber law', author: 'sukumar ray', bookFormat: 'poetry' }, // already there
          { id: 'wishlist:2', title: 'Brand New Wish', author: 'X', bookFormat: 'comics' }, // id collides with the seed
          { title: 'Grihabhangam' }, // also in the owned library
          { title: 'The Circus Ship' }, // matches wishlist:2 without an author: nothing new
          { title: 'Pinocchio', author: 'Carlo Collodi', bookFormat: 'chapter_book' }, // fills the blank format
        ]),
        'merge',
      ),
    );
    expect(summary).toMatchObject({ added: 2, updated: 1, skipped: 2 });
    const api = result.current;
    expect(api.byId.get('wishlist:2')?.title).toBe('The Circus Ship');
    const wish = api.records.find((r) => r.title === 'Brand New Wish')!;
    expect(wish).toMatchObject({ source: 'wishlist', bookFormat: 'comics', copyCount: 0 });
    expect(wish.id).toMatch(/^wishlist:import:/);
    const grih = api.records.find((r) => r.source === 'wishlist' && r.title === 'Grihabhangam')!;
    expect(grih.ownedMatches).toEqual([{ id: 'owned:new:1', kind: 'exact', score: 1 }]);
    expect(api.byId.get('wishlist:4')?.bookFormat).toBe('chapter_book');
    expect(api.stats).toMatchObject({ wishlist: 6, owned: 3 });
  });

  it('replace swaps the wishlist but keeps purchases and the library', async () => {
    const env = makeEnv();
    const first = await mountReady(env);
    await call(() => first.result.current.markBought('wishlist:1'));
    const summary = await call(() =>
      first.result.current.applyImport(importOf('wishlist', [{ id: 'wishlist:1', title: 'Totally Different' }, { id: 'wishlist:50', title: 'Another' }]), 'replace'),
    );
    expect(summary).toMatchObject({ added: 2, updated: 0, skipped: 0 });
    const api = first.result.current;
    expect(api.records.filter((r) => r.source === 'wishlist').map((r) => r.title)).toEqual(['Totally Different', 'Another']);
    expect(api.stats.owned).toBe(3);
    expect(api.fair[0].title).toBe('Habber Jabber Law'); // history keeps its own snapshot
    expect(Number.isFinite(api.stats.wishlistLeft)).toBe(true);
    first.unmount();

    const second = await mountReady(env);
    expect(second.result.current.records.filter((r) => r.source === 'wishlist')).toHaveLength(2);
    expect(second.result.current.fair).toHaveLength(1);
  });
});

describe('applyImport: fair + validation', () => {
  it('merges purchases by id and never replaces the fair log', async () => {
    const env = makeEnv();
    const first = await mountReady(env);
    await call(() => first.result.current.markBought('wishlist:1')); // id1
    const summary = await call(() =>
      first.result.current.applyImport(
        importOf('fair', [], {
          skipped: 1,
          purchases: [
            purchaseOf({ id: 'imp1' }), // new, unlisted
            purchaseOf({ id: 'imp2', recordId: 'wishlist:3', unlisted: false, title: 'Tales From Shakespeare' }), // new, linked
            purchaseOf({ id: 'imp1' }), // identical to the first row
            { ...first.result.current.fair[0], stall: 'Z9' }, // same id, changed
            purchaseOf({ id: 'imp3', recordId: 'wishlist:1', unlisted: false, title: 'Habber Jabber Law' }), // already in the bag
            purchaseOf({ id: 'imp4', title: '' }), // no title
          ],
        }),
        'replace',
      ),
    );
    expect(summary.added).toBe(2);
    expect(summary.updated).toBe(1);
    expect(summary.skipped).toBe(1 + 1 + 1 + 1);
    expect(summary.warnings.join(' ')).toMatch(/merged/i);

    const api = first.result.current;
    expect(api.fair.map((p) => p.id).sort()).toEqual(['id1', 'imp1', 'imp2']);
    expect(api.fair.find((p) => p.id === 'id1')?.stall).toBe('Z9');
    expect(api.byId.has('fair:imp1')).toBe(true); // imported unlisted buy shows up as a record
    expect(api.boughtIds).toEqual(new Set(['wishlist:1', 'wishlist:3']));
    first.unmount();

    const second = await mountReady(env);
    expect(second.result.current.fair).toHaveLength(3);
  });

  it('rejects unknown kinds, modes and empty input without touching state', async () => {
    const { result } = await mountReady(makeEnv());
    const before = result.current.records;
    await expect(result.current.applyImport({ ...importOf('library', []), kind: 'bogus' as never }, 'merge')).rejects.toThrow(/not a library/i);
    await expect(result.current.applyImport(importOf('library', []), 'overwrite' as never)).rejects.toThrow(/merge.*replace/i);
    await expect(result.current.applyImport(null as never, 'merge')).rejects.toThrow(/nothing to import/i);
    expect(result.current.records).toBe(before);
  });
});

describe('backup', () => {
  async function busyApp(env = makeEnv()) {
    const h = await mountReady(env);
    const api = () => h.result.current;
    await call(() => api().markBought('wishlist:1', { stall: 'A1', price: '120' }));
    env.advance(1000);
    await call(() => api().markBought('wishlist:2'));
    env.advance(1000);
    await call(() => api().logUnlisted({ title: 'Surprise', author: 'Nobody' }));
    await call(() => api().addLibraryBook({ title: 'my own book', copyCount: 2 }));
    await call(() => api().updateLibraryBook('owned:english:1', { copyCount: 9 }));
    await call(() => api().removeLibraryBook('owned:new:1'));
    await call(() => api().applyImport(importOf('wishlist', [{ id: 'wishlist:csv:1', title: 'Imported Wish' }]), 'merge'));
    return h;
  }

  it('round-trips everything: export -> reset -> restore gives the identical catalog and haul', async () => {
    const env = makeEnv();
    const h = await busyApp(env);
    const json = h.result.current.exportBackupJson();
    const parsed = JSON.parse(json);
    expect(parsed).toMatchObject({ schema: BACKUP_SCHEMA, version: 1 });
    expect(new Date(parsed.exportedAt).toISOString()).toBe(parsed.exportedAt);
    const snapshot = { records: h.result.current.records, fair: h.result.current.fair, stats: h.result.current.stats };

    await call(() => h.result.current.resetToSeed());
    expect(h.result.current.records).toEqual(SEED.records);

    const summary = await call(() => h.result.current.restoreBackupJson(json));
    expect(summary).toMatchObject({ added: 3 + 2, skipped: 0, warnings: [] });
    expect(summary.updated).toBe(2); // one override + one removal
    expect(h.result.current.records).toEqual(snapshot.records);
    expect(h.result.current.fair).toEqual(snapshot.fair);
    expect(h.result.current.stats).toEqual(snapshot.stats);
    h.unmount();

    const again = await mountReady(env); // and it was written to disk
    expect(again.result.current.records).toEqual(snapshot.records);
    expect(again.result.current.fair).toEqual(snapshot.fair);
  });

  it('restores into a brand-new device (empty database)', async () => {
    const env = makeEnv();
    const h = await busyApp(env);
    const json = h.result.current.exportBackupJson();
    const snapshot = { records: h.result.current.records, fair: h.result.current.fair };
    h.unmount();

    freshIndexedDB(); // "another phone"
    const other = await mountReady(env);
    expect(other.result.current.fair).toEqual([]);
    await call(() => other.result.current.restoreBackupJson(json));
    expect(other.result.current.records).toEqual(snapshot.records);
    expect(other.result.current.fair).toEqual(snapshot.fair);
  });

  it('round-trips a replaced library too', async () => {
    const env = makeEnv();
    const h = await mountReady(env);
    await call(() => h.result.current.applyImport(importOf('library', [{ id: 'owned:csv:1', title: 'Only Book', copyCount: 2 }]), 'replace'));
    const json = h.result.current.exportBackupJson();
    await call(() => h.result.current.resetToSeed());
    await call(() => h.result.current.restoreBackupJson(json));
    expect(h.result.current.records.filter((r) => r.source === 'owned').map((r) => r.title)).toEqual(['Only Book']);
  });

  it('warns about edits to books that are not in this catalog version', async () => {
    const { result } = await mountReady(makeEnv());
    const json = JSON.stringify({
      schema: BACKUP_SCHEMA,
      version: 1,
      exportedAt: new Date().toISOString(),
      fair: [],
      overlay: { added: [], overrides: { 'owned:gone:9': { copyCount: 4 } }, removed: ['owned:gone:10'], replaced: { owned: false, wishlist: false } },
    });
    const summary = await call(() => result.current.restoreBackupJson(json));
    expect(summary.warnings).toHaveLength(1);
    expect(summary.warnings[0]).toMatch(/2 edited or removed/);
  });

  it('rejects garbage and foreign JSON with a clear error and applies nothing', async () => {
    const env = makeEnv();
    const h = await busyApp(env);
    const good = JSON.parse(h.result.current.exportBackupJson());
    const mutate = (fn: (b: typeof good) => void) => {
      const copy = structuredClone(good);
      fn(copy);
      return JSON.stringify(copy);
    };
    const goodText = JSON.stringify(good);

    const cases: [string, string, RegExp][] = [
      ['empty file', '', /empty/i],
      ['broken JSON', '{oops', /not valid JSON/i],
      ['array', '[]', /not a Book Fair/i],
      ['null', 'null', /not a Book Fair/i],
      ['foreign JSON', JSON.stringify({ schema: 'something-else', version: 1, fair: [], overlay: {} }), /not a Book Fair/i],
      ['missing version', mutate((b) => delete b.version), /version/i],
      ['newer version', mutate((b) => (b.version = 99)), /newer version/i],
      ['fair is not a list', mutate((b) => (b.fair = {})), /fair must be a list/i],
      ['purchase without title', mutate((b) => (b.fair[0].title = '')), /fair\[0\]\.title/],
      ['purchase with bad time', mutate((b) => (b.fair[0].boughtAt = 'yesterday')), /boughtAt/],
      ['unlisted flag contradicts recordId', mutate((b) => (b.fair[0].unlisted = !b.fair[0].unlisted)), /unlisted/],
      ['duplicate purchase ids', mutate((b) => (b.fair[1].id = b.fair[0].id)), /duplicate/i],
      ['overlay missing', mutate((b) => delete b.overlay), /overlay must be an object/i],
      ['record with derived source', mutate((b) => (b.overlay.added[0].source = 'fair_addition')), /source/],
      ['record with unknown age code', mutate((b) => (b.overlay.added[0].ageGroups = ['Z'])), /age code/i],
      ['record with negative copies', mutate((b) => (b.overlay.added[0].copyCount = -1)), /copyCount/],
      ['record id of the wrong kind', mutate((b) => (b.overlay.added[0].id = 'fair:abc')), /id/],
      ['duplicate record ids', mutate((b) => b.overlay.added.push(structuredClone(b.overlay.added[0]))), /duplicate/i],
      ['override of a non-editable field', mutate((b) => (b.overlay.overrides['owned:english:1'].id = 'owned:x')), /not an editable field/i],
      ['override with an invalid key', goodText.replace('"overrides":{', '"overrides":{"__proto__":{"title":"x"},'), /invalid record id/i],
      ['removed list with a number', mutate((b) => b.overlay.removed.push(5)), /removed/],
      ['replaced flags not booleans', mutate((b) => (b.overlay.replaced = { owned: 'yes', wishlist: false })), /replaced/],
    ];

    const beforeRecords = h.result.current.records;
    const beforeFair = h.result.current.fair;
    for (const [name, text, message] of cases) {
      let error: unknown;
      await call(() => h.result.current.restoreBackupJson(text).catch((e) => (error = e)));
      expect(error, name).toBeInstanceOf(BackupError);
      expect((error as Error).message, name).toMatch(message);
      expect(h.result.current.records, name).toBe(beforeRecords);
      expect(h.result.current.fair, name).toBe(beforeFair);
    }

    // nothing was written to disk either
    h.unmount();
    const again = await mountReady(env);
    expect(again.result.current.fair).toEqual(beforeFair);
    expect(again.result.current.records).toEqual(beforeRecords);
  });
});

describe('applyImport: re-importing your own fair haul export', () => {
  it('does not add an unlisted pickup that is already in the bag (the CSV row has a different id)', async () => {
    const { result } = await mountReady(makeEnv());
    const mine = await call(() => result.current.logUnlisted({ title: 'Mystery Find', author: 'A. Writer' }));
    const sameRow = { ...mine, id: 'imp-abc123', boughtAt: mine.boughtAt + 400 }; // exports keep whole seconds
    const other = { ...mine, id: 'imp-zzz999', title: 'A Different Find' };
    const summary = await call(() => result.current.applyImport(importOf('fair', [], { purchases: [sameRow, other] }), 'merge'));
    expect(summary).toMatchObject({ added: 1, updated: 0, skipped: 1 });
    expect(result.current.fair.map((p) => p.title).sort()).toEqual(['A Different Find', 'Mystery Find']);
    // importing the same file again changes nothing
    const again = await call(() => result.current.applyImport(importOf('fair', [], { purchases: [sameRow, other] }), 'merge'));
    expect(again).toMatchObject({ added: 0, skipped: 2 });
    expect(result.current.fair).toHaveLength(2);
  });
});
