import { json } from '@sveltejs/kit';
import { listDatasets } from '$lib/server/dataset-store';
import { getSource } from '$lib/server/sources/registry';
import type { SourceId } from '$lib/types';

export async function GET({ params }) {
	const source = getSource(params.source);
	if (!source) {
		return json({ success: false, error: `Source inconnue: ${params.source}` }, { status: 404 });
	}

	try {
		const snapshots = await listDatasets(params.source as SourceId);
		return json({ success: true, snapshots });
	} catch (error) {
		const message = error instanceof Error ? error.message : 'Erreur inconnue';
		console.error(`[${params.source.toUpperCase()}] SNAPSHOTS ERROR:`, message);
		return json({ success: false, error: message }, { status: 500 });
	}
}
