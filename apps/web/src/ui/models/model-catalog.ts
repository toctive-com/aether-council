import type { ModelInfo } from '@aether/shared';
import { useEffect, useState } from 'react';
import { ApiRequestError, fetchModels } from '../../net/api';

export type CatalogState =
  | { status: 'loading' }
  | { status: 'ready'; models: ModelInfo[] }
  | { status: 'error'; message: string };

let pending: Promise<ModelInfo[]> | null = null;

/** One request per page load, shared by every picker on the page; a failure is retried later. */
function loadCatalog(): Promise<ModelInfo[]> {
  pending ??= fetchModels()
    .then((catalog) => catalog.models)
    .catch((error: unknown) => {
      pending = null;
      throw error;
    });
  return pending;
}

/** For tests. */
export function resetCatalogCache(): void {
  pending = null;
}

/** The OpenRouter models a council can run on, fetched on first use (browser only). */
export function useModelCatalog(): CatalogState {
  const [state, setState] = useState<CatalogState>({ status: 'loading' });
  useEffect(() => {
    let live = true;
    loadCatalog().then(
      (models) => live && setState({ status: 'ready', models }),
      (error: unknown) =>
        live &&
        setState({
          status: 'error',
          message:
            error instanceof ApiRequestError
              ? error.message
              : 'The model list could not be loaded.',
        }),
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}
