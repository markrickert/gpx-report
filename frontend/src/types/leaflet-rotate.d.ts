// leaflet-rotate ships no types. Declare the map options and methods the
// trip recap uses (see lib/leaflet-rotate.ts).
import "leaflet";

declare module "leaflet" {
  interface MapOptions {
    rotate?: boolean;
    bearing?: number;
    rotateControl?: boolean | { position?: ControlPosition; closeOnZeroBearing?: boolean };
    touchRotate?: boolean;
    shiftKeyRotate?: boolean;
  }

  interface Map {
    setBearing(degrees: number): this;
    getBearing(): number;
  }
}

declare module "leaflet-rotate";
