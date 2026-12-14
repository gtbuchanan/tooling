import { mkdirSync, writeFileSync } from 'node:fs';
import nodePath from 'node:path';
import { createPlanContext } from '#src/codegen/plan-context.js';
import type { WorkspaceDiscovery } from '#src/core/discovery.js';
import type { Logger } from '#src/core/logger.js';
import {
  type Finding,
  type Plan,
  planFindings,
} from '#src/tasks/toolchain.js';

type Write = Extract<Finding, { kind: 'write' }>;

/**
 * What `gtb verify` prints for the findings: every change a write would make,
 * prefixed with its path, and every problem as it stands, since only the plan
 * knows the hand edit that fixes one. One closing line names the sync that
 * applies the writes.
 */
export const reportFindings = (findings: readonly Finding[]): readonly string[] => [
  ...findings.flatMap(finding => (finding.kind === 'write'
    ? finding.changes.map(change => `${finding.path}: ${change}`)
    : finding.message)),
  ...(findings.some(({ kind }) => kind === 'write') ? ['run gtb sync to apply these changes'] : []),
];

/**
 * Options for {@link syncPlans}.
 */
export interface SyncPlansOptions {
  /**
   * Discovers the workspace afresh, since a pass's writes can change what
   * the next pass discovers.
   */
  readonly discover: () => Promise<WorkspaceDiscovery>;
  /**
   * What the first pass plans from, before anything has been written.
   */
  readonly discovery: WorkspaceDiscovery;
  readonly force: boolean;
  readonly logger: Logger;
}

/*
 * A pass only plans what earlier passes' writes made newly applicable, so
 * the chain is as long as the longest run of steps each enabling the next.
 * Hitting the limit means a plan keeps writing what it just wrote.
 */
const maxPasses = 5;

const applyWrite = (logger: Logger, { changes, content, path }: Write): void => {
  mkdirSync(nodePath.dirname(path), { recursive: true });
  writeFileSync(path, content);
  logger.info(`wrote ${path}`);
  for (const change of changes) {
    logger.info(`  ${change}`);
  }
};

/*
 * Two plans writing one file would each overwrite the other on every pass,
 * which would otherwise surface as a plan that never settles.
 */
const assertOneWriterPerFile = (writes: readonly Write[]): void => {
  const paths = writes.map(({ path }) => path);
  const shared = [...new Set(paths.filter((path, index) => paths.indexOf(path) !== index))];
  if (shared.length > 0) {
    throw new Error(`more than one plan writes ${shared.join(', ')}`);
  }
};

const syncPass = async (
  plans: readonly Plan[],
  options: SyncPlansOptions,
  discovery: WorkspaceDiscovery,
  pass: number,
): Promise<readonly string[]> => {
  const findings = planFindings(plans, createPlanContext(discovery, { force: options.force }));
  const writes = findings.filter(finding => finding.kind === 'write');
  if (writes.length === 0) {
    return reportFindings(findings);
  }
  if (pass > maxPasses) {
    const paths = writes.map(({ path }) => path).join(', ');
    throw new Error(
      `gtb sync did not settle after ${String(maxPasses)} passes: still writing ${paths}`,
    );
  }
  assertOneWriterPerFile(writes);
  for (const write of writes) {
    applyWrite(options.logger, write);
  }
  return syncPass(plans, options, await options.discover(), pass + 1);
};

/**
 * Applies every plan's writes, re-planning against fresh discovery until
 * a pass plans none, and returns the problems that pass still finds.
 */
export const syncPlans = async (
  plans: readonly Plan[],
  options: SyncPlansOptions,
): Promise<readonly string[]> => syncPass(plans, options, options.discovery, 1);
