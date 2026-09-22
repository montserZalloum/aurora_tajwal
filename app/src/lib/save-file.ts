/**
 * Hand a fetched file to the browser's own «save as».
 *
 * The bytes reach the screen through `api.getFile` rather than through a link, because a
 * link cannot produce the typed `ApiError` a refusal has to arrive as. That leaves the
 * saving itself to be done by hand, and this is the three lines that do it — in one
 * place, because the object URL has to be REVOKED and the version of this that lives
 * inline in a component is the version that forgets: every un-revoked blob URL pins its
 * bytes in memory for the life of the document, and an HR clerk opening twenty scans in
 * an afternoon is 200 MB the tab never gives back.
 */
export function saveFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = window.document.createElement('a')
  link.href = url
  link.download = fileName
  // Firefox only follows a synthetic click on a link that is in the document.
  window.document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
