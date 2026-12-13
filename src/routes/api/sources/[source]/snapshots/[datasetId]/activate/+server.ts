import { json } from '@sveltejs/kit';
import { DatasetNotFoundError, setActiveDataset } from '$lib/server/dataset-store';
import { getSource } from '$lib/server/sources/registry';
import type { SourceId } from '$lib/types';

export async function POST({ params }) {
	const source = getSource(params.source);
	if (!source) {
		return json({ success: false, error: `Source inconnue: ${params.source}` }, { status: 404 });
	}

	try {
		await setActiveDataset(params.source as SourceId, params.datasetId);
		return json({ success: true, datasetId: params.datasetId });
	} catch (error) {
		if (error instanceof DatasetNotFoundError) {
			return json({ success: false, error: error.message }, { status: 404 });
		}
		const message = error instanceof Error ? error.message : 'Erreur inconnue';
		console.error(`[${params.source.toUpperCase()}] ACTIVATE ERROR:`, message);
		return json({ success: false, error: message }, { status: 500 });
	}
}
