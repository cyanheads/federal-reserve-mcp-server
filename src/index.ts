#!/usr/bin/env node
/**
 * @fileoverview federal-reserve-mcp-server MCP server entry point. Registers all FRED
 * tools and wires the FredApiService and CanvasBridgeService during setup.
 * @module index
 */

import { existsSync } from 'node:fs';
import { createApp } from '@cyanheads/mcp-ts-core';
import { normalizeEnv } from '@cyanheads/mcp-ts-core/config';
import type { AnyToolDefinition } from '@cyanheads/mcp-ts-core/tools';
import { getServerConfig } from './config/server-config.js';
import { fedreserveBrowseCategoriesTool } from './mcp-server/tools/definitions/fedreserve-browse-categories.tool.js';
import { fedreserveDataframeDescribeTool } from './mcp-server/tools/definitions/fedreserve-dataframe-describe.tool.js';
import { buildFedreserveDataframeDropTool } from './mcp-server/tools/definitions/fedreserve-dataframe-drop.tool.js';
import { fedreserveDataframeQueryTool } from './mcp-server/tools/definitions/fedreserve-dataframe-query.tool.js';
import { fedreserveGetFomcTool } from './mcp-server/tools/definitions/fedreserve-get-fomc.tool.js';
import { buildFedreserveGetObservationsTool } from './mcp-server/tools/definitions/fedreserve-get-observations.tool.js';
import { fedreserveGetRegionalDataTool } from './mcp-server/tools/definitions/fedreserve-get-regional-data.tool.js';
import { fedreserveGetReleaseTool } from './mcp-server/tools/definitions/fedreserve-get-release.tool.js';
import { fedreserveGetReleaseTableTool } from './mcp-server/tools/definitions/fedreserve-get-release-table.tool.js';
import { buildFedreserveGetSeriesTool } from './mcp-server/tools/definitions/fedreserve-get-series.tool.js';
import { fedreserveListReleaseDatesTool } from './mcp-server/tools/definitions/fedreserve-list-release-dates.tool.js';
import { fedreserveSearchSeriesTool } from './mcp-server/tools/definitions/fedreserve-search-series.tool.js';
import { initCanvasBridge } from './services/canvas-bridge/canvas-bridge.js';
import { getFredApiService, initFredApiService } from './services/fred/fred-service.js';

// Read Node's .env before seeding the default. createApp validates the result.
if (existsSync('.env')) process.loadEnvFile();
if (normalizeEnv(process.env).CANVAS_PROVIDER_TYPE === undefined) {
  process.env.CANVAS_PROVIDER_TYPE = 'duckdb';
}

const tools: AnyToolDefinition[] = [
  fedreserveSearchSeriesTool,
  fedreserveBrowseCategoriesTool,
  fedreserveGetReleaseTool,
  fedreserveGetReleaseTableTool,
  fedreserveGetRegionalDataTool,
  fedreserveGetFomcTool,
  fedreserveListReleaseDatesTool,
  fedreserveDataframeDescribeTool,
  fedreserveDataframeQueryTool,
];

await createApp({
  name: 'federal-reserve-mcp-server',
  title: 'federal-reserve-mcp-server',
  /**
   * No tool here calls `ctx.requestInput`, so nothing needs the session store.
   * `MCP_SESSION_MODE` still wins when a deployment sets it; this declaration is
   * what a source run and the container resolve to otherwise. Canvas provenance
   * and TTL live in `ctx.state` (tenant-scoped storage), which session mode does
   * not touch.
   */
  sessionMode: 'stateless',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  instructions:
    "Use the fedreserve_* tools to query FRED economic time series (Federal Reserve Bank of St. Louis). A free FRED_API_KEY is required at startup. Discover series IDs like UNRATE via fedreserve_search_series, fedreserve_browse_categories or fedreserve_get_release. Read metadata with fedreserve_get_series and observations or ALFRED vintages with fedreserve_get_observations. Preserve observation strings, including trailing zeros. Use fedreserve_get_regional_data for geographic comparisons. Query staged tables from multi-series or large pulls with fedreserve_dataframe_query when DataCanvas is enabled. Use fedreserve_list_release_dates for the publication calendar and fedreserve_get_release_table for a release's components. For FOMC meeting dates, statements, implementation notes and minutes, use fedreserve_get_fomc from the Board of Governors.",
  tools,
  skills: 'skills',
  resources: [],
  prompts: [],
  teardown() {
    getFredApiService().dispose();
  },
  setup(core) {
    const { dataframeDrop, clampLimits } = getServerConfig();
    initFredApiService();
    initCanvasBridge(core.canvas);
    // setup runs before the framework builds the tool registry.
    tools.push(
      buildFedreserveGetSeriesTool(clampLimits),
      buildFedreserveGetObservationsTool(clampLimits),
      buildFedreserveDataframeDropTool(dataframeDrop),
    );
  },
});
