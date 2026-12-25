import {offlineFiles} from "../offline/build.js";

// Word-splitting rules for other languages are large and load only when needed.
const wordSplitting = file => file.isDynamicEntry && /engine-render\/lib\/es\/(?!index)/.test(file.facadeModuleId);
export default {plugins: [offlineFiles({skip: wordSplitting})]};
