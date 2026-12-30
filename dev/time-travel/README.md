# The time tool

The real CaCi web app on a clock you can move, for checking by hand what happens over weeks, months and years (T-483).
Local development only: never published, loopback only, refused with `NODE_ENV=production`.

```
npm run dev:time                          # the app on http://localhost:8090/, the control page on http://127.0.0.1:4319/
npm run dev:time -- --data ./data-time-2  # a fresh start in another folder
```

How to use it, and the steps for a circle that repeats every year, are in `RUNNING-THE-TEST-APPS.md`.

- `clock.mjs`: the system's clock plus a shift. It keeps running, and only goes forward.
- `folder.mjs`: the tool works only in a folder it made (`time-tool.json` marks it and keeps the shift), so it can never
  move the time of real data.
- `app.mjs`: starts the service with that clock and the control page's server. Its settings are fixed here; the
  environment is not read, so it always uses the demo model.
- `public/`: the control page.

The service itself has no setting, route or command that changes its time (`src/service/clock-end-to-end.test.ts`).
Automated tests need none of this: they give `startService` a clock (`src/service/editions-through-time.test.ts`).
