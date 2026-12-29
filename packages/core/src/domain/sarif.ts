import type {
  Log,
  PhysicalLocation,
  PropertyBag,
  Region,
  ReportingDescriptor,
  Result,
  Run,
} from "sarif";

import { getRuleMetadata } from "../catalog/rules.ts";
import type { Diagnostic } from "./diagnostic.ts";

const SARIF_SCHEMA = "https://json.schemastore.org/sarif-2.1.0.json";
const SARIF_VERSION = "2.1.0" as const;

const CELL_FRAGMENT = /#cell=\d+&output=\d+$/u;

const encodeArtifactUri = (uri: string, notebookUris?: ReadonlySet<string>) => {
  const match = CELL_FRAGMENT.exec(uri);
  const candidate = match?.[0] ?? "";

  const isNotebookFragment =
    candidate.length > 0 &&
    (notebookUris === undefined
      ? uri
          .slice(0, uri.length - candidate.length)
          .toLowerCase()
          .includes(".ipynb")
      : notebookUris.has(uri));

  const fragment = isNotebookFragment ? candidate : "";

  const path = uri
    .slice(0, uri.length - fragment.length)
    .split("/")
    .map(encodeURIComponent)
    .join("/");

  return `${path}${fragment}`;
};

const toSarifResult = (
  item: Diagnostic,
  notebookUris?: ReadonlySet<string>
) => {
  const physicalLocation: PhysicalLocation = {
    artifactLocation: {
      uri: encodeArtifactUri(item.location.uri, notebookUris),
    },
  };

  if (item.location.line !== undefined) {
    const region: Region = {
      startLine: item.location.line,
    };

    if (item.location.column !== undefined) {
      region.startColumn = item.location.column;
    }

    physicalLocation.region = region;
  }

  const properties: PropertyBag = {
    citation: item.citation,
    fix: item.fix,
    outcome: item.outcome,
    why: item.why,
  };

  if (item.location.path !== undefined) {
    properties["path"] = item.location.path;
  }

  if (item.location.selector !== undefined) {
    properties["selector"] = item.location.selector;
  }

  const isReview = item.outcome === "cantTell";

  return {
    kind: isReview ? "review" : "fail",
    level: isReview ? "none" : item.severity,
    locations: [{ physicalLocation }],
    message: {
      text: `${item.message} Why: ${item.why} Fix: ${item.fix} (${item.citation})`,
    },
    properties,
    ruleId: item.ruleId,
  } satisfies Result;
};

const toSarifRule = (id: string) => {
  const meta = getRuleMetadata(id);

  if (meta === undefined) {
    return { id } satisfies ReportingDescriptor;
  }

  return {
    fullDescription: { text: meta.expectation },
    help: { text: meta.remediation },
    id,
    properties: {
      domain: meta.domain,
      layer: meta.layer,
      profiles: meta.profiles,
      strength: meta.strength,
    },
    shortDescription: { text: meta.summary },
  } satisfies ReportingDescriptor;
};

/** Serializes XVX diagnostics to a SARIF 2.1.0 log object. */
export const toSarifLog = (
  diagnostics: readonly Diagnostic[],
  toolVersion: string,
  executionErrors: readonly string[] = [],
  notebookUris?: ReadonlySet<string>
) => {
  const uniqueRuleIds = [...new Set(diagnostics.map((item) => item.ruleId))];

  const results = diagnostics
    .values()
    .filter((item) => item.outcome === "failed" || item.outcome === "cantTell")
    .map((item) => toSarifResult(item, notebookUris))
    .toArray();

  const run: Run = {
    results,
    tool: {
      driver: {
        informationUri: "https://github.com/bjoernaagaard/xvx",
        name: "xvx",
        rules: uniqueRuleIds.map(toSarifRule),
        version: toolVersion,
      },
    },
  };

  if (executionErrors.length > 0) {
    run.invocations = [
      {
        executionSuccessful: false,
        toolExecutionNotifications: executionErrors.map((text) => ({
          level: "error" as const,
          message: { text },
        })),
      },
    ];
  }

  return {
    $schema: SARIF_SCHEMA,
    runs: [run],
    version: SARIF_VERSION,
  } satisfies Log;
};
