import type { CaciController } from '../caci/index.js';
import type { EntryController } from '../circles/index.js';
import { respond } from './capture-routes.js';
import { asJson, circleRoute, ok, type CircleRoutesOptions } from './circle-routes.js';
import { clearCookie } from './cookies.js';
import type { ApiResponse, Route, RouteContext } from './router.js';

export interface EntryRoutesOptions extends Pick<CircleRoutesOptions, 'cookieName' | 'secureCookies'> {
  readonly entries: EntryController;
  /** Only `entryFacts` is used: what the brain says about one entry, through the asker's own view of it. */
  readonly caci: Pick<CaciController, 'entryFacts'>;
}

/**
 * The people taking part in a circle whose members see only their own entries (R-030): entries, their links to accounts, and the comments
 * on them. The controller decides everything from the session: a person outside the circle gets the answer for a circle that does not
 * exist, and an entry that is not for the caller gets the answer for one that does not exist.
 */
export function createEntryRoutes(options: EntryRoutesOptions): readonly Route[] {
  const { entries, caci } = options;
  const route = (rules: { body?: readonly string[]; query?: readonly string[] }, run: Parameters<typeof circleRoute>[2]) => circleRoute(options, rules, run);
  const none = { body: [] as readonly string[] };
  const cookieName = options.cookieName ?? 'caci_session';

  return [
    {
      method: 'GET',
      path: '/api/circles/:id/entries',
      handler: route(none, async (ctx, token) => {
        const r = await entries.list(token, ctx.params.id);
        return r.ok ? ok({ status: 200, body: asJson(r.value) }) : r;
      }),
    },
    {
      method: 'POST',
      path: '/api/circles/:id/entries',
      handler: route({}, async (ctx, token) => {
        const r = await entries.create(token, ctx.params.id, ctx.body);
        return r.ok ? ok({ status: 201, body: { entry: asJson(r.value) } }) : r;
      }),
    },
    {
      method: 'PATCH',
      path: '/api/circles/:id/entries/:handle',
      handler: route({}, async (ctx, token) => {
        const r = await entries.rename(token, ctx.params.id, ctx.params.handle, ctx.body);
        return r.ok ? ok({ status: 200, body: { entry: asJson(r.value) } }) : r;
      }),
    },
    {
      method: 'PUT',
      path: '/api/circles/:id/entries/:handle/person',
      handler: route({}, async (ctx, token) => {
        const r = await entries.link(token, ctx.params.id, ctx.params.handle, ctx.body);
        return r.ok ? ok({ status: 200, body: { entry: asJson(r.value) } }) : r;
      }),
    },
    {
      method: 'DELETE',
      path: '/api/circles/:id/entries/:handle/person',
      handler: route(none, async (ctx, token) => {
        const r = await entries.unlink(token, ctx.params.id, ctx.params.handle);
        return r.ok ? ok({ status: 200, body: { entry: asJson(r.value) } }) : r;
      }),
    },
    {
      method: 'GET',
      path: '/api/circles/:id/entries/:handle/facts',
      handler: async (ctx: RouteContext): Promise<ApiResponse> => {
        // the session, the body and the query are checked as on every other route; the read itself is the brain's, with its own errors
        const checked = await circleRoute(options, none, async () => ok({ status: 204 }))(ctx);
        if (checked.status !== 204) return checked;
        const r = await caci.entryFacts(ctx.cookies[cookieName], { circleId: ctx.params.id, handle: ctx.params.handle });
        if (r.ok) return { status: 200, body: asJson(r.value) };
        const signedOut = r.error.source === 'caci' && r.error.error.code === 'UNAUTHENTICATED';
        return respond(r.error, signedOut ? [clearCookie(cookieName, { secure: options.secureCookies ?? false })] : undefined, 'status');
      },
    },
    {
      method: 'GET',
      path: '/api/circles/:id/entries/:handle/notes',
      handler: route(none, async (ctx, token) => {
        const r = await entries.notes(token, ctx.params.id, ctx.params.handle);
        return r.ok ? ok({ status: 200, body: asJson(r.value) }) : r;
      }),
    },
    {
      method: 'POST',
      path: '/api/circles/:id/entries/:handle/notes',
      handler: route({}, async (ctx, token) => {
        const r = await entries.addNote(token, ctx.params.id, ctx.params.handle, ctx.body);
        return r.ok ? ok({ status: 201, body: { note: asJson(r.value) } }) : r;
      }),
    },
    {
      method: 'DELETE',
      path: '/api/circles/:id/entries/:handle/notes/:noteId',
      handler: route(none, async (ctx, token) => {
        const r = await entries.deleteNote(token, ctx.params.id, ctx.params.handle, ctx.params.noteId);
        return r.ok ? ok({ status: 204 }) : r;
      }),
    },
  ];
}
