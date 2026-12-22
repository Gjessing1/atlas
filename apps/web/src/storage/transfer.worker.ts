// Thin adapter: the jobs themselves live in @atlas/app-hooks (rule 1).
import { serveTransfers } from '@atlas/app-hooks/transfer-worker';

serveTransfers();
