import { calculateLayout } from './planning.mjs?v=16'

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ layout: calculateLayout(data) })
  } catch (e) {
    self.postMessage({ error: e.message })
  }
}
