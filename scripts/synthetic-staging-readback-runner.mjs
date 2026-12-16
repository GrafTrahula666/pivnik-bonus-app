import { createSyntheticGitHubTransport } from './synthetic-staging-github-transport.mjs';
import { createSyntheticRailwayTransport } from './synthetic-staging-railway-transport.mjs';
import { acquireSyntheticCombinedReadback } from './synthetic-staging-combined-readback.mjs';

/**
 * Single in-process composition point for an independently authorized operator.
 * No CLI, credential discovery, deployment client, journal, or snapshot inputs.
 * githubFetch and railwayInvoke are trusted host dependencies, not user input.
 * The caller must independently verify least privilege of both connections.
 */
export async function runSyntheticStagingReadback({
  expectedHead, expectedDeploymentId, githubToken, artifactHosts,
  githubFetch, railwayInvoke
} = {}) {
  const githubReaders = createSyntheticGitHubTransport({
    token: githubToken, artifactHosts, fetchImpl: githubFetch
  });
  const railwayReaders = createSyntheticRailwayTransport({ invoke: railwayInvoke });
  return acquireSyntheticCombinedReadback({
    githubReaders, railwayReaders, expectedHead, expectedDeploymentId
  });
}
