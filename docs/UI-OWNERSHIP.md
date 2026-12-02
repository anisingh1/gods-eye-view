# Application UI ownership

The standalone entry composes the UI with the application's layer, terrain,
navigation and rendering operations. `src/ui/applicationShell.js` receives those
instances, constructs and assembles the controls, connects their explicit inputs
and coordinates shutdown. Panel layout scheduling, loading notices, recording
presentation and DOM lookup have focused owners. `shellFacade.js` preserves the
methods used by layers, scene playback and voice. It delegates; new behavior
belongs with its owner. There is one application per page.

| Owner | Responsibility |
| --- | --- |
| `navigationController.js` | Navigation generation, tracking release and camera authority |
| `locationNavigation.js` | Destination lookup/selection, orbit, world jumps and globe-reset completion |
| `visualSettings.js` | Detection overrides, fixed visual policy, restoration and render-loop lifetime |
| `panelChrome.js` | Disclosure, docking and layout |
| `panelNavigation.js` | Desktop panel rails: each side's offered panels and the open one |
| `layerBindings.js` | Data-manager attachment, selected-record adoption and camera-entry listeners |
| `displayBindings.js` | Keyboard/display subscriptions |
| `shareRestoration.js` | Initial share/layer restoration and cancellation |
| `shellFeedback.js` | Loading feedback, notices and toast lifetime |
| `sceneControls.js` | Scene prompts, panel listeners, shot rows, playback and recording presentation, keyboard cancellation |
| `contextControls.js` | Nearby installation search and Clear Selected Layers |
| `radioControls.js` | Radio panel, compact controls and tuner; tuner calculations are pure (`radioTunerModel.js`) |
| `locationControls.js` | City/POI rows, search and reset bindings, location readouts and the orbit indicator |
| `locationSearch.js` | One lookup at a time: cancels superseded searches, checks camera authority before flight and results |
| `layerPanel.js` | Renderer-free layer rows, feed feedback, counts, focus-preserving chips and toggle listeners |
| `mapSourceControls.js` | Map Source chips, source-state subscriptions and selection feedback; loading stays with the map controller |
| `visualEffects.js` | Fixed bloom-off/sharpen-0.8 initialization through the renderer effects port; no DOM |

**Shared control CSS.** Shared styles own ordinary control surfaces and
interaction states; feature CSS owns surrounding layout and context-specific
sizing. `style.css` imports component styles in their original cascade order.
The shared inline field variant owns density and spinner treatment. Radio supplies its
field palette and disabled opacity through the `--gev-field-*` variables and
keeps compact typography and arrow space locally.

Owners that present UI do so through Vue: they publish plain view objects to a
Pinia store in `src/ui/stores/`, views in `src/ui/views/` render them, and user
actions return through the handlers the owner connects to that store. See
[Building UI](../CONTRIBUTING.md#building-ui).

Owners receive named services, elements, operations and readers, never the
application shell itself. Readers resolve a replaceable collaborator at use
time; operations cross an ownership boundary without copying its state, and
the facade exposes existing properties as delegates rather than duplicate
state. Clear Selected Layers shares the Context owner, so an older restore
cannot replay over a newer Clear action.

Shutdown has two phases. First revoke input, listeners, queued presentation,
deferred navigation, camera-entry listeners, lookups, timers and rendering
work, and settle pending globe resets; Scene controls stop at once. Then await
pending layer transactions, detach layer services and destroy scene resources.
Destroying VisualEffects releases fixed post-processing resources. Late callbacks
cannot acquire the camera or repaint removed presentation. Manager replacement
also releases subscriptions and the previous Directions module even if the
replacement does not provide a Directions layer.

Source-contract tests follow both sides of delegated wiring. Lifecycle tests
exercise pending reset cancellation, stale camera callbacks, replacement and
idempotent teardown. Browser acceptance covers the composed application, including
share restoration, scene commands, navigation, display and voice.
