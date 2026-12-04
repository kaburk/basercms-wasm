// 同梱していない PHP の版を読み込もうとしたときの代わり
export function getPHPLoaderModule() { throw new Error('この版の PHP は同梱していません（8.4 のみ）'); }
export function getIntlExtensionPath() { throw new Error('この版の PHP は同梱していません（8.4 のみ）'); }
