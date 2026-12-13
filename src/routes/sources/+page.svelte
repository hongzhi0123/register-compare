<script lang="ts">
	import { onMount } from 'svelte';
	import SourceUpload from '$lib/components/SourceUpload.svelte';

	interface SourceMeta {
		id: string;
		name: string;
		country: string;
		accentColor: string;
		uploadFormats: Array<'json' | 'csv'>;
		downloadUrl: string | null;
		downloadLabel: string | null;
		downloadSupported: boolean;
	}

	interface Snapshot {
		datasetId: string;
		sourceId: string;
		createdAt: string;
		method: 'upload' | 'download' | 'api';
		sourceUrl: string | null;
		format: 'json' | 'csv' | 'html' | 'unknown';
		rowCount: number;
		bytes: number;
		sha256: string | null;
		parserVersion: string;
		active: boolean;
	}

	interface SourceState extends SourceMeta {
		snapshots: Snapshot[];
		loading: boolean;
		error: string | null;
		actionError: string | null;
		expanded: boolean;
		busy: string | null;
	}

	let sources = $state<SourceState[]>([]);
	let loading = $state(true);
	let pageError = $state<string | null>(null);

	const COUNTRY_LABELS: Record<string, string> = {
		EU: 'European Union (EBA)',
		DE: 'Germany (BaFin)',
		FR: 'France (REGAFI)',
		AT: 'Austria (FMA)'
	};
	const COUNTRY_ORDER = ['EU', 'DE', 'FR', 'AT'];

	const ACCENT_CLASSES: Record<string, string> = {
		blue: 'border-blue-200 bg-blue-50 text-blue-700',
		red: 'border-red-200 bg-red-50 text-red-700',
		green: 'border-green-200 bg-green-50 text-green-700',
		amber: 'border-amber-200 bg-amber-50 text-amber-700',
		purple: 'border-purple-200 bg-purple-50 text-purple-700'
	};

	function accentClasses(color: string): string {
		return ACCENT_CLASSES[color] ?? ACCENT_CLASSES.blue;
	}

	interface SourceGroup {
		country: string;
		sources: SourceState[];
	}

	function groupSources(): SourceGroup[] {
		const groups = new Map<string, SourceState[]>();
		for (const source of sources) {
			const key = source.country || 'Other';
			const bucket = groups.get(key) ?? [];
			bucket.push(source);
			groups.set(key, bucket);
		}

		return Array.from(groups.entries())
			.map(([country, groupedSources]) => ({ country, sources: groupedSources }))
			.sort((a, b) => {
				const ai = COUNTRY_ORDER.indexOf(a.country);
				const bi = COUNTRY_ORDER.indexOf(b.country);
				return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
			});
	}

	const grouped = $derived(groupSources());

	function updateSource(id: string, patch: Partial<SourceState>): void {
		sources = sources.map((source) => (source.id === id ? { ...source, ...patch } : source));
	}

	async function fetchSnapshots(sourceId: string): Promise<Snapshot[]> {
		const response = await fetch(`/api/sources/${encodeURIComponent(sourceId)}/snapshots`);
		const payload = (await response.json()) as {
			success: boolean;
			snapshots?: Snapshot[];
			error?: string;
		};

		if (!response.ok || !payload.success) {
			throw new Error(payload.error || 'Impossible de charger les snapshots');
		}

		return payload.snapshots ?? [];
	}

	async function loadAll(): Promise<void> {
		loading = true;
		pageError = null;

		try {
			const response = await fetch('/api/sources');
			if (!response.ok) throw new Error('Impossible de charger les sources');

			const metas = (await response.json()) as SourceMeta[];
			sources = metas.map((meta) => ({
				...meta,
				snapshots: [],
				loading: true,
				error: null,
				actionError: null,
				expanded: false,
				busy: null
			}));

			await Promise.all(
				sources.map(async (source) => {
					try {
						const snapshots = await fetchSnapshots(source.id);
						updateSource(source.id, { snapshots });
					} catch (error) {
						updateSource(source.id, {
							error: error instanceof Error ? error.message : 'Erreur inconnue'
						});
					} finally {
						updateSource(source.id, { loading: false });
					}
				})
			);
		} catch (error) {
			pageError = error instanceof Error ? error.message : 'Erreur inconnue';
		} finally {
			loading = false;
		}
	}

	async function reload(sourceId: string): Promise<void> {
		updateSource(sourceId, { loading: true, error: null, actionError: null });
		try {
			const snapshots = await fetchSnapshots(sourceId);
			updateSource(sourceId, { snapshots });
		} catch (error) {
			updateSource(sourceId, {
				error: error instanceof Error ? error.message : 'Erreur inconnue'
			});
		} finally {
			updateSource(sourceId, { loading: false });
		}
	}

	async function activate(sourceId: string, datasetId: string): Promise<void> {
		updateSource(sourceId, { busy: datasetId, actionError: null });
		try {
			const response = await fetch(
				`/api/sources/${encodeURIComponent(sourceId)}/snapshots/${encodeURIComponent(datasetId)}/activate`,
				{ method: 'POST' }
			);
			const payload = (await response.json()) as { success: boolean; error?: string };
			if (!response.ok || !payload.success) {
				throw new Error(payload.error || "Impossible d'activer ce snapshot");
			}
			await reload(sourceId);
		} catch (error) {
			updateSource(sourceId, {
				actionError: error instanceof Error ? error.message : 'Erreur inconnue'
			});
		} finally {
			updateSource(sourceId, { busy: null });
		}
	}

	async function remove(sourceId: string, datasetId: string): Promise<void> {
		if (!confirm(`Supprimer le snapshot ${datasetId} ?`)) return;

		updateSource(sourceId, { busy: datasetId, actionError: null });
		try {
			const response = await fetch(
				`/api/sources/${encodeURIComponent(sourceId)}/snapshots/${encodeURIComponent(datasetId)}`,
				{ method: 'DELETE' }
			);
			const payload = (await response.json()) as { success: boolean; error?: string };
			if (!response.ok || !payload.success) {
				throw new Error(payload.error || 'Impossible de supprimer ce snapshot');
			}
			await reload(sourceId);
		} catch (error) {
			updateSource(sourceId, {
				actionError: error instanceof Error ? error.message : 'Erreur inconnue'
			});
		} finally {
			updateSource(sourceId, { busy: null });
		}
	}

	async function handleUploaded(
		sourceId: string,
		payload: { datasetId: string; count: number }
	): Promise<void> {
		updateSource(sourceId, { busy: payload.datasetId, actionError: null });
		try {
			const response = await fetch(
				`/api/sources/${encodeURIComponent(sourceId)}/snapshots/${encodeURIComponent(payload.datasetId)}/activate`,
				{ method: 'POST' }
			);
			const data = (await response.json()) as { success: boolean; error?: string };
			if (!response.ok || !data.success) {
				throw new Error(data.error || "Impossible d'activer le snapshot importé");
			}
			await reload(sourceId);
		} catch (error) {
			updateSource(sourceId, {
				actionError: error instanceof Error ? error.message : 'Erreur inconnue'
			});
		} finally {
			updateSource(sourceId, { busy: null });
		}
	}

	async function downloadSource(sourceId: string): Promise<void> {
		updateSource(sourceId, { busy: 'download', actionError: null });
		try {
			const response = await fetch(`/api/sources/${encodeURIComponent(sourceId)}/download`, {
				method: 'POST'
			});
			const data = (await response.json()) as {
				success: boolean;
				error?: string;
				datasetId?: string;
				count?: number;
			};
			if (!response.ok || !data.success) {
				throw new Error(data.error || 'Téléchargement impossible');
			}
			await reload(sourceId);
			updateSource(sourceId, { expanded: true });
		} catch (error) {
			updateSource(sourceId, {
				actionError: error instanceof Error ? error.message : 'Erreur inconnue',
				expanded: true
			});
		} finally {
			updateSource(sourceId, { busy: null });
		}
	}

	function toggle(sourceId: string): void {
		const source = sources.find((item) => item.id === sourceId);
		if (source) updateSource(sourceId, { expanded: !source.expanded });
	}

	function activeSnapshot(source: SourceState): Snapshot | null {
		return source.snapshots.find((snapshot) => snapshot.active) ?? null;
	}

	function activeSnapshotLabel(source: SourceState): string {
		const active = activeSnapshot(source);
		if (!active) return '';
		return `${formatDate(active.createdAt)} · ${active.rowCount.toLocaleString()} rows · ${formatBytes(active.bytes)}`;
	}

	function formatDate(value: string): string {
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) return value;
		return date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
	}

	function formatBytes(bytes: number): string {
		if (!bytes || bytes <= 0) return '—';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	function shortHash(hash: string | null): string {
		return hash ? `${hash.slice(0, 10)}…` : '—';
	}

	function methodLabel(method: string): string {
		if (method === 'download') return 'Download';
		if (method === 'api') return 'API';
		return 'Upload';
	}

	onMount(() => {
		void loadAll();
	});
</script>

<svelte:head>
	<title>Data sources · register-compare</title>
</svelte:head>

<div class="mx-auto max-w-6xl">
	<div class="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
		<div>
			<h1 class="text-2xl font-bold text-gray-900">Data sources</h1>
			<p class="mt-1 max-w-3xl text-sm text-gray-600">
				Manage register snapshots. Each source has one active snapshot; the comparison page will use
				the active snapshot.
			</p>
		</div>
		<a
			href="/"
			class="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
		>
			← Back to comparison
		</a>
	</div>

	{#if pageError}
		<div class="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
			{pageError}
		</div>
	{/if}

	{#if loading && sources.length === 0}
		<div class="rounded-lg border border-gray-200 bg-white p-6 text-sm text-gray-500">
			Loading sources…
		</div>
	{/if}

	{#each grouped as group (group.country)}
		<section class="mb-8">
			<h2 class="mb-3 text-xs font-semibold tracking-wide text-gray-500 uppercase">
				{COUNTRY_LABELS[group.country] ?? group.country}
			</h2>

			<div class="space-y-4">
				{#each group.sources as source (source.id)}
					<article class="overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
						<div class="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between">
							<div class="min-w-0">
								<div class="flex flex-wrap items-center gap-2">
									<h3 class="text-base font-semibold text-gray-900">{source.name}</h3>
									<span
										class="inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium {accentClasses(
											source.accentColor
										)}"
									>
										{source.country}
									</span>
									<span class="text-xs text-gray-400">
										{source.uploadFormats.map((format) => format.toUpperCase()).join(' / ')}
									</span>
								</div>

								{#if source.loading}
									<p class="mt-2 text-sm text-gray-500">Loading snapshots…</p>
								{:else if source.error}
									<p class="mt-2 text-sm text-red-600">{source.error}</p>
								{:else if activeSnapshot(source)}
									<p class="mt-2 text-sm text-gray-600">
										Active:
										<span class="font-medium">{activeSnapshotLabel(source)}</span>
									</p>
								{:else}
									<p class="mt-2 text-sm text-amber-700">No active snapshot.</p>
								{/if}

								{#if !source.loading && !source.error}
									<p class="mt-1 text-xs text-gray-400">
										{source.snapshots.length} snapshot{source.snapshots.length === 1 ? '' : 's'}
									</p>
								{/if}
							</div>

							<div class="flex shrink-0 flex-wrap items-center gap-2">
								<button
									type="button"
									class="rounded-md border border-emerald-300 bg-white px-3 py-1.5 text-sm font-medium text-emerald-700 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40"
									onclick={() => downloadSource(source.id)}
									disabled={!source.downloadSupported || source.busy !== null || source.loading}
									title={source.downloadSupported
										? 'Download the whole register from the official source'
										: 'Download not implemented for this source yet'}
								>
									{source.busy === 'download' ? 'Downloading…' : 'Download'}
								</button>
								{#if source.downloadUrl}
									<a
										href={source.downloadUrl}
										target="_blank"
										rel="noreferrer"
										class="rounded-md border border-blue-300 bg-white px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-50"
									>
										{source.downloadLabel ?? 'Official source'} ↗
									</a>
								{/if}
								<SourceUpload
									sourceId={source.id}
									sourceName={source.name}
									accentColor={source.accentColor}
									uploadFormats={source.uploadFormats}
									onLoaded={(payload) => handleUploaded(source.id, payload)}
								/>
								<button
									type="button"
									class="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
									onclick={() => toggle(source.id)}
								>
									{source.expanded ? 'Hide snapshots' : 'Snapshots'}
								</button>
								<button
									type="button"
									class="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
									onclick={() => reload(source.id)}
									disabled={source.loading}
								>
									Refresh
								</button>
							</div>
						</div>

						{#if source.expanded}
							<div class="border-t border-gray-100 bg-gray-50/50 p-5">
								{#if source.actionError}
									<div class="mb-3 rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">
										{source.actionError}
									</div>
								{/if}

								{#if source.snapshots.length === 0}
									<p class="text-sm text-gray-500">
										No snapshots yet. Use the upload action above, or the official source link, to add
										one.
									</p>
								{:else}
									<div class="overflow-x-auto">
										<table class="w-full text-sm">
											<thead>
												<tr class="border-b border-gray-200 text-left text-xs tracking-wide text-gray-500 uppercase">
													<th class="py-2 pr-4 font-medium">Snapshot</th>
													<th class="py-2 pr-4 font-medium">Rows</th>
													<th class="py-2 pr-4 font-medium">Size</th>
													<th class="py-2 pr-4 font-medium">Method</th>
													<th class="py-2 pr-4 font-medium">SHA-256</th>
													<th class="py-2 pr-4 font-medium">Status</th>
													<th class="py-2 text-right font-medium">Actions</th>
												</tr>
											</thead>
											<tbody>
												{#each source.snapshots as snapshot (snapshot.datasetId)}
													<tr class="border-b border-gray-100 last:border-0">
														<td class="py-2 pr-4 whitespace-nowrap text-gray-700">
															{formatDate(snapshot.createdAt)}
														</td>
														<td class="py-2 pr-4 text-gray-700">
															{snapshot.rowCount.toLocaleString()}
														</td>
														<td class="py-2 pr-4 text-gray-700">{formatBytes(snapshot.bytes)}</td>
														<td class="py-2 pr-4 text-gray-700">{methodLabel(snapshot.method)}</td>
														<td class="py-2 pr-4 font-mono text-xs text-gray-500">
															{shortHash(snapshot.sha256)}
														</td>
														<td class="py-2 pr-4">
															{#if snapshot.active}
																<span
																	class="inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700"
																>
																	Active
																</span>
															{:else}
																<span class="text-gray-400">—</span>
															{/if}
														</td>
														<td class="py-2 text-right whitespace-nowrap">
															{#if !snapshot.active}
																<button
																	type="button"
																	class="rounded-md border border-blue-300 bg-white px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50"
																	onclick={() => activate(source.id, snapshot.datasetId)}
																	disabled={source.busy === snapshot.datasetId}
																>
																	Set active
																</button>
															{/if}
															<button
																type="button"
																class="ml-2 rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
																onclick={() => remove(source.id, snapshot.datasetId)}
																disabled={snapshot.active || source.busy === snapshot.datasetId}
																title={snapshot.active
																	? 'Activate another snapshot before deleting this one'
																	: 'Delete snapshot'}
															>
																Delete
															</button>
														</td>
													</tr>
												{/each}
											</tbody>
										</table>
									</div>
								{/if}
							</div>
						{/if}
					</article>
				{/each}
			</div>
		</section>
	{/each}

	{#if !loading && sources.length === 0 && !pageError}
		<div class="rounded-lg border border-gray-200 bg-white p-6 text-sm text-gray-500">
			No sources configured.
		</div>
	{/if}
</div>
