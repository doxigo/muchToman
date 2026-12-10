import { bindings, defineConfig, exports } from "cf/config";

export default defineConfig({
	worker: {
		name: "muchtoman-sync",
		compatibilityDate: "2026-08-05",
		compatibilityFlags: [
			"nodejs_compat",
		],
		entrypoint: "src/index.ts",
		workersDev: true,
		observability: {
			enabled: true,
			logs: {
				invocationLogs: false,
			},
		},
		assets: {
			notFoundHandling: "single-page-application",
		},
		domains: [
			"sync.muchtoman.com",
		],
		env: {
			RATES_ORIGIN: bindings.text("https://rates.muchtoman.com"),
			HOUSEHOLD: bindings.durableObject({
				/**
				 * cf migrate: `HOUSEHOLD` binds to `Household`, which this Worker exports. Use `exports.Household` from `cloudflare:workers` (or `ctx.exports.Household`) instead: it's typed, and in a Preview it stays inside the Preview. Then remove `HOUSEHOLD` from `worker.env`.
				 * @see https://developers.cloudflare.com/workers/runtime-apis/context/#exports
				 */
				worker: "muchtoman-sync",
				exportName: "Household",
			}),
			CLAIM_LIMIT: bindings.rateLimit({
				namespace: "1001",
				simple: {
					limit: 5,
					period: 60,
				},
			}),
			API_LIMIT: bindings.rateLimit({
				namespace: "1002",
				simple: {
					limit: 1200,
					period: 60,
				},
			}),
			MEMBERSHIP_LIMIT: bindings.rateLimit({
				namespace: "1003",
				simple: {
					limit: 30,
					period: 60,
				},
			}),
			ASSETS: bindings.assets(),
		},
		exports: {
			Household: exports.durableObject({
				storage: "sqlite",
			}),
		},
	},
});
