/** The standalone tool catalog for voice, loaded the first time voice needs it. */
import {
  disabledActionReason,
  enabledTools,
  enabledToolServices,
} from '../featurePolicy.js';
import { ToolError } from '../tools/catalog.js';

let pending = null;

export function loadToolCatalog() {
  pending ??= Promise.all([
    import('../tools/index.js'),
    import('../tools/services.js'),
  ]).then(
    ([
      { composeCatalog, coreTools, catalogForSurface },
      { createToolServices },
    ]) =>
      catalogForSurface(
        composeCatalog({
          tools: enabledTools(coreTools),
          services: enabledToolServices(
            createToolServices({
              fetchImpl: (...args) => globalThis.fetch(...args),
              appUrl: new URL(globalThis.document.baseURI).origin,
            }),
          ),
          interceptors: [
            (call, next) => {
              const reason = disabledActionReason(call.tool.name, call.args);
              if (reason) throw new ToolError('unsupported', reason);
              return next(call);
            },
          ],
        }),
        'voice',
      ),
  );
  pending.catch(() => {
    pending = null;
  });
  return pending;
}
