namespace Rauchmelder {
  // The build replaces these unique tokens with the verified local image bytes.
  export const assets = {
    house: '__EMBED_HOUSE__',
    detector: '__EMBED_DETECTOR__',
    ceiling: '__EMBED_CEILING__'
  } as const;
}
