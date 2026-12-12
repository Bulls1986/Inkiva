declare module '*.svg';
declare module '*.png';
declare module '*.jpg';
declare module '*.jpeg';
declare module '*.gif';
declare module '*.bmp';
declare module '*.tiff';
declare module '*.css';
declare module '*.css?inline';
declare module '*.woff';
declare module '*.woff2';
declare module '*.woff2?inline' {
    const dataUri: string;
    export default dataUri;
}
declare module 'joplin-turndown-plugin-gfm';
declare module 'katex/dist/katex.mjs' {
    import katex from 'katex';

    export default katex;
}
declare module 'katex/dist/contrib/mhchem.mjs';
declare module 'prismjs/plugins/keep-markup/prism-keep-markup';
declare module 'prismjs/dependencies';
declare module '@marktext/file-icons';
