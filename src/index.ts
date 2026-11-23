import { runInspectionCommand } from "./cli.js";
import { runEvaluationCommand } from "./evaluate-cli.js";

try {
  const args = process.argv.slice(2);
  console.log(args[0] === "evaluate" ? await runEvaluationCommand(args.slice(1)) : await runInspectionCommand(args));
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
