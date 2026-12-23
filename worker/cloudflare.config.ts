import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
	worker: {
		name: "muchtoman-rates",
		compatibilityDate: "2026-08-04",
		entrypoint: "src/index.ts",
		workersDev: true,
		observability: {
			enabled: true,
			logs: {
				invocationLogs: false,
			},
		},
		assets: {
			runWorkerFirst: true,
		},
		domains: [
			"rates.muchtoman.com",
		],
		triggers: [
			triggers.fetch({
				pattern: "muchtoman.com/*",
				zone: "muchtoman.com",
			}),
			triggers.fetch({
				pattern: "www.muchtoman.com/*",
				zone: "muchtoman.com",
			}),
			// Each edition of /rates built ahead: RATES_SCHEDULES in src/index.ts, word for word.
			triggers.scheduled({ schedule: "*/10 * * * *" }),
			triggers.scheduled({ schedule: "5-55/10 * * * *" }),
		],
		env: {
			USAGE: bindings.analyticsEngineDataset({
				name: "muchtoman_daily",
			}),
			CRASHES: bindings.analyticsEngineDataset({
				name: "muchtoman_crashes",
			}),
			FEEDBACK: bindings.sendEmail({
				destinationAddress: "hey@muchtoman.com",
				allowedSenderAddresses: [
					"feedback@muchtoman.com",
				],
			}),
			ASSETS: bindings.assets(),
			// No id: the first deploy creates the namespace.
			RATES: bindings.kv(),
		},
	},
});
