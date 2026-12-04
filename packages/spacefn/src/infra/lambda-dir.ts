/** Where `vite build` puts an AWS App's Function and its client files, from the project root. */
export const lambdaDir = (out: string) => `dist/lambda/${out || "app"}`;
