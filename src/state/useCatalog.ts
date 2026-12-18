import { useContext } from 'react';
import { CatalogContext, type CatalogApi } from './catalogContext';

export function useCatalog(): CatalogApi {
  const api = useContext(CatalogContext);
  if (!api) throw new Error('useCatalog() must be used inside <CatalogProvider>.');
  return api;
}
