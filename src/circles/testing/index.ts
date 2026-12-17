import type { EditionStore } from '../editions.js';
import type { EntryStore } from '../entries.js';
import type { EntryNoteStore } from '../entry-notes.js';
import type { CircleStore } from '../store.js';
import { circleStoreCases } from './cases.js';
import { editionStoreCases } from './edition-cases.js';
import { entryStoreCases } from './entry-cases.js';
import { entryNoteStoreCases } from './entry-note-cases.js';
import type { ConformanceOptions, MakeCircleStore, TestApi } from './types.js';

export type { CaseGroup, CircleStoreCase, ConformanceOptions, MakeCircleStore, TestApi } from './types.js';

/**
 * Registers the circle store conformance suite with your test runner. Every `CircleStore` must pass it.
 *
 * ```ts
 * import { describe, it } from 'vitest';
 * runCircleStoreConformance(() => createMyCircleStore(), { describe, it });
 * ```
 *
 * `makeStore` is called at least once per test (some cases need two) and each call must return a
 * fresh, empty store that shares nothing with the others; use `options.dispose` to clean up.
 */
export function runCircleStoreConformance(makeStore: MakeCircleStore, testApi: TestApi, options: ConformanceOptions = {}): void {
  testApi.describe('circle store conformance', () => {
    const wanted = options.groups ?? (['core', 'grants', 'joinlinks', 'joinrequests'] as const);
    for (const testCase of circleStoreCases().filter((c) => wanted.includes(c.group ?? 'core'))) {
      testApi.it(testCase.name, async () => {
        const made: CircleStore[] = [];
        const makeOne = async (): Promise<CircleStore> => {
          const store = await makeStore();
          made.push(store);
          return store;
        };
        try {
          await testCase.run(await makeOne(), makeOne);
        } finally {
          for (const store of made) await options.dispose?.(store);
        }
      });
    }
  });
}

/** Registers the entry store conformance suite (R-030 D7), used in the same way. Every `EntryStore` must pass it. */
export function runEntryStoreConformance(makeStore: () => Promise<EntryStore> | EntryStore, testApi: TestApi, options: { readonly dispose?: (store: EntryStore) => Promise<void> | void } = {}): void {
  testApi.describe('entry store conformance', () => {
    for (const testCase of entryStoreCases()) {
      testApi.it(testCase.name, async () => {
        const made: EntryStore[] = [];
        const makeOne = async (): Promise<EntryStore> => {
          const store = await makeStore();
          made.push(store);
          return store;
        };
        try {
          await testCase.run(await makeOne(), makeOne);
        } finally {
          for (const store of made) await options.dispose?.(store);
        }
      });
    }
  });
}

/** Registers the conformance suite for comments on an entry (R-030 D18), used in the same way. Every `EntryNoteStore` must pass it. */
export function runEntryNoteStoreConformance(makeStore: () => Promise<EntryNoteStore> | EntryNoteStore, testApi: TestApi, options: { readonly dispose?: (store: EntryNoteStore) => Promise<void> | void } = {}): void {
  testApi.describe('entry note store conformance', () => {
    for (const testCase of entryNoteStoreCases()) {
      testApi.it(testCase.name, async () => {
        const made: EntryNoteStore[] = [];
        const makeOne = async (): Promise<EntryNoteStore> => {
          const store = await makeStore();
          made.push(store);
          return store;
        };
        try {
          await testCase.run(await makeOne(), makeOne);
        } finally {
          for (const store of made) await options.dispose?.(store);
        }
      });
    }
  });
}

/** Registers the edition store conformance suite (R-029 D6, D15), used in the same way. Every `EditionStore` must pass it. */
export function runEditionStoreConformance(makeStore: () => Promise<EditionStore> | EditionStore, testApi: TestApi, options: { readonly dispose?: (store: EditionStore) => Promise<void> | void } = {}): void {
  testApi.describe('edition store conformance', () => {
    for (const testCase of editionStoreCases()) {
      testApi.it(testCase.name, async () => {
        const made: EditionStore[] = [];
        const makeOne = async (): Promise<EditionStore> => {
          const store = await makeStore();
          made.push(store);
          return store;
        };
        try {
          await testCase.run(await makeOne(), makeOne);
        } finally {
          for (const store of made) await options.dispose?.(store);
        }
      });
    }
  });
}
