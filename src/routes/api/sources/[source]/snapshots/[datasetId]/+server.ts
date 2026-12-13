import { json } from '@sveltejs/kit';
import {
	ActiveDatasetError,
	DatasetNotFoundError,
	deleteDataset
} from '$lib/server/dataset-store';
import { getSource } from '$lib/server/sources/registry';
import type { SourceId } from '$lib/types';

export async function DELETE({ params }) {
	const source = getSource(params.source);
	if (!source) {
		return json({ success: false, error: `Source inconnue: ${params.source}` }, { status: 404 });
	}

	try {
		await deleteDataset(params.source as SourceId, params.datasetId);
		return json({ success: true });
	} catch (error) {
		if (error instanceof DatasetNotFoundError) {
			return json({ success: false, error: error.message }, { status: 404 });
		}
		if (error instanceof ActiveDatasetError) {
			return json({ success: false, error: error.message }, { status: 409 });
		}
		const message = error instanceof Error ? error.message : 'Erreur inconnue';
		console.error(`[${params.source.toUpperCase()}] DELETE ERROR:`, message);
		return json({ success: false, error: message }, { status: 500 });
	}
}
