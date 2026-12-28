import { formatRuleCitations, toSarifLog } from "@xvx/core";
import type { Diagnostic, RuleMetadata } from "@xvx/core";
import { Console, Effect, Predicate } from "effect";
import { CliOutput } from "effect/cli";

/** Sends invalid invocation help and errors to stderr so stdout remains clean. */
export const usageToStderr = CliOutput.layerPresenter({
  present: (event) =>
    event._tag === "InvalidInvocation"
      ? Effect.gen(function* presentUsage() {
          const formatter = yield* CliOutput.Formatter;
          yield* Console.error(formatter.formatHelpDoc(event.helpDoc));
          yield* Console.error(formatter.formatErrors(event.errors));
        })
      : CliOutput.defaultPresenter.present(event),
});

const describeCause = (cause: unknown) => {
  const reason = Predicate.hasProperty(cause, "message")
    ? cause.message
    : cause;

  if (!Predicate.isString(reason)) {
    return "";
  }

  // WARNING: Vega-Lite includes the entire input in invalidSpec errors.
  if (reason.startsWith("Invalid specification ")) {
    return "Invalid specification. Expected a mark or composition.";
  }

  const [line = ""] = Bun.stripANSI(reason)
    .trim()
    .split(/[\r\n]/u, 1);

  return line;
};

/** Formats one failure per input, including a readable cause without its stack. */
export const formatInputError = (uri: string, { cause, message }: Error) => {
  const detail = describeCause(cause);
  const separator = message.endsWith(".") ? " " : ": ";

  const summary =
    detail.length > 0 && detail !== message
      ? `${message}${separator}${detail}`
      : message;

  return `${uri}: ${summary}`;
};

/** Prints one failure per input, including a readable cause without its stack. */
export const printInputError = (uri: string, error: Error) =>
  Console.error(formatInputError(uri, error));

const formatDiagnosticText = (item: Diagnostic, batch: boolean) => {
  const { line, path, selector, uri } = item.location;
  const detail = selector ?? path;

  const place = batch
    ? [uri, detail].filter(Boolean).join(" ")
    : (detail ?? uri);

  const location = line === undefined ? place : `${uri}:${line}`;

  return [
    `[${item.severity.toUpperCase()}/${item.outcome}] ${item.ruleId} (${location})`,
    `  ${item.message}`,
    `  Why: ${item.why}`,
    `  Fix: ${item.fix}`,
    `  Ref: ${item.citation}`,
  ].join("\n");
};

/** Writes diagnostics to stdout in text, JSON, or SARIF 2.1.0 format. */
export const printDiagnostics = (
  diagnostics: readonly Diagnostic[],
  format: "json" | "sarif" | "text",
  toolVersion: string,
  batch: boolean,
  executionErrors: readonly string[] = []
) => {
  if (format === "sarif") {
    return Console.log(
      JSON.stringify(toSarifLog(diagnostics, toolVersion, executionErrors))
    );
  }

  if (format === "json") {
    return Console.log(JSON.stringify(diagnostics));
  }

  if (diagnostics.length === 0) {
    return Console.log("No figure lint issues found.");
  }

  return Console.log(
    diagnostics.map((item) => formatDiagnosticText(item, batch)).join("\n\n")
  );
};

/** Writes built-in rule metadata to stdout in text or JSON format. */
export const printRules = (
  rules: readonly RuleMetadata[],
  format: "json" | "text"
) => {
  if (format === "json") {
    return Console.log(JSON.stringify(rules));
  }

  return Console.log(
    rules
      .map(
        (rule) =>
          `${rule.id} [${rule.layer}/${rule.domain}/${rule.defaultSeverity}] — ${rule.summary} (${formatRuleCitations(rule.id)})`
      )
      .join("\n")
  );
};
