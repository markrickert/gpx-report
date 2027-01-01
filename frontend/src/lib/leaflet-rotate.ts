// Side-effect import: leaflet-rotate patches the global `L` that leaflet sets
// on window, so leaflet must load first. The plugin adds its rotate control
// to every map by default; turn that off so only maps that opt in with
// `rotate` change (the trip recap draws its own slider instead).
import L from "leaflet";
import "leaflet-rotate";

L.Map.mergeOptions({ rotateControl: false });
