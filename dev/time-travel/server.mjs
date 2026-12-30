// Starts the time tool against the built service: `npm run dev:time` (see README.md here). `--data <folder>` uses another folder.
import { assertLocalDevelopment, startTimeTool } from './app.mjs';
import { DEFAULT_FOLDER, openFolder } from './folder.mjs';

const stop = (message) => {
  console.error(message);
  process.exit(1);
};
try {
  assertLocalDevelopment();
} catch (error) {
  stop(error.message);
}
const args = process.argv.slice(2);
if (args.length !== 0 && !(args.length === 2 && args[0] === '--data' && args[1] !== '')) stop('Use: npm run dev:time [-- --data <folder>]');
const path = args[1] ?? DEFAULT_FOLDER;
const folder = openFolder(path, process.env.CACI_DATA_DIR || './data');
if (folder.problem !== undefined) stop(folder.problem);

const { startService, parseServiceConfig } = await import('../../dist/service/index.js');
const tool = await startTimeTool({ startService, parseServiceConfig }, {
  folder,
  appPort: Number(process.env.TIME_APP_PORT ?? 8090),
  controlPort: Number(process.env.TIME_CONTROL_PORT ?? 4319),
  onWarning: (message) => console.error(`Warning: ${message}.`),
}).catch((error) => stop(`Could not start: ${error.message}`));
console.log(`The time tool (local development only). Its data is in ${path}, not in your app's.`);
console.log(`The app:       ${tool.appUrl}   (register there: it has its own accounts; the back office is at /admin)`);
console.log(`Move the time: ${tool.controlUrl}`);
console.log(`It is now ${new Date(tool.now()).toString()} there. Press Ctrl+C to stop; the next start goes on from that time.`);
process.on('SIGINT', async () => {
  await tool.close();
  process.exit(0);
});
