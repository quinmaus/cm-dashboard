// Runs paper.js away from the page, so the page keeps moving.
import * as paper from "./paper.js?v=scanner";

const tasks = {
  find: ({ picture, quick }) => paper.findPaper(picture, { quick }),
  make({ picture, corners, turn, look, longest }) {
    const { data, width, height, shape, bits } = paper.clean(paper.flatten(picture, corners, turn, longest), look);
    return { data, width, height, shape, bits };
  }
};
onmessage = ({ data: { id, task, value } }) => {
  try { const result = tasks[task](value); postMessage({ id, result }, result?.data ? [result.data.buffer] : []); }
  catch (error) { postMessage({ id, error: error.message }); }
};
