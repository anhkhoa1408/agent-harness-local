import { ExecutionErrorCode } from "./constants/execution-error-code";
import { Parser } from "tap-parser";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import type { CheckSpec } from "../../domain/contracts";
import type { EvidenceCounts as Counts } from "../../application/verification";

export async function parseEvidence(
  format: CheckSpec["reportFormat"],
  text: string,
): Promise<Counts> {
  if (format === "exit-code") return { executed: null, failed: 0, skipped: 0 };
  if (format === "tap")
    return new Promise((resolve) => {
      const parser = new Parser();
      let executed = 0;
      let skipped = 0;
      let failed = 0;
      parser.on("result", (result) => {
        if (result.closingTestPoint) return;

        if (result.skip || result.todo) skipped++;
        else {
          executed++;
          if (!result.ok) failed++;
        }
      });
      parser.on("complete", (currentEvent) =>
        resolve({
          executed,
          failed: currentEvent.ok ? failed : Math.max(1, failed),
          skipped: Math.max(skipped, currentEvent.skip + currentEvent.todo),
        }),
      );
      parser.end(text);
    });
  if (XMLValidator.validate(text) !== true)
    throw new Error(ExecutionErrorCode.INVALID_JUNIT);
  const xml = new XMLParser({
    ignoreAttributes: false,
    processEntities: false,
  }).parse(text);
  let executed = 0;
  let failed = 0;
  let skipped = 0;

  function walk(value: unknown) {
    if (!value || typeof value !== "object") return;

    for (const [key, currentValue] of Object.entries(value)) {
      if (key === "testcase") {
        for (const item of Array.isArray(currentValue)
          ? currentValue
          : [currentValue]) {
          executed++;

          if (item && typeof item === "object") {
            if ("failure" in item || "error" in item) failed++;
            if ("skipped" in item) skipped++;
          }
        }
      } else walk(currentValue);
    }
  }

  if (!xml.testsuites && !xml.testsuite)
    throw new Error(ExecutionErrorCode.INVALID_JUNIT);
  walk(xml);

  return { executed, failed, skipped };
}
