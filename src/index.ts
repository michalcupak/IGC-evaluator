import { runInspectionCommand } from "./cli.js";

try {
  console.log(await runInspectionCommand(process.argv.slice(2)));
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
