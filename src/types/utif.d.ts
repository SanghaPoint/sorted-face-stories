declare module "utif" {
  export interface IFD extends Record<string, unknown> {
    width?: number;
    height?: number;
  }

  export interface UTIFModule {
    decode(data: ArrayBuffer): IFD[];
    decodeImage(data: ArrayBuffer, ifd: IFD): void;
    toRGBA8(ifd: IFD): Uint8Array;
  }

  const UTIF: UTIFModule;
  export default UTIF;
  export const decode: UTIFModule["decode"];
  export const decodeImage: UTIFModule["decodeImage"];
  export const toRGBA8: UTIFModule["toRGBA8"];
}