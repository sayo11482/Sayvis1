export async function call(method, payload = {}) {
  let result
  if (window.sayvisNative) {
    result = await window.sayvisNative.call(method, payload)
  } else {
    const token = document.querySelector('meta[name="sayvis-preview-token"]')?.content || ''
    const response = await fetch('./api/call', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sayvis-Token': token },
      body: JSON.stringify({ method, payload }),
    })
    result = await response.json()
  }
  if (!result?.ok) throw new Error(result?.error || 'ارتباط با میز کار برقرار نشد.')
  return result.data
}
