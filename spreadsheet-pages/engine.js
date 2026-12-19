import {createUniver, LocaleType, mergeLocales, defaultTheme} from '@univerjs/presets';
import {UniverSheetsCorePreset} from '@univerjs/preset-sheets-core';
import CoreLocale from '@univerjs/preset-sheets-core/locales/en-US';
import '@univerjs/preset-sheets-core/lib/index.css';
import {UniverSheetsSortPreset} from '@univerjs/preset-sheets-sort';
import SortLocale from '@univerjs/preset-sheets-sort/locales/en-US';
import '@univerjs/preset-sheets-sort/lib/index.css';
import {UniverSheetsFilterPreset} from '@univerjs/preset-sheets-filter';
import FilterLocale from '@univerjs/preset-sheets-filter/locales/en-US';
import '@univerjs/preset-sheets-filter/lib/index.css';
import {UniverSheetsConditionalFormattingPreset} from '@univerjs/preset-sheets-conditional-formatting';
import ConditionalFormattingLocale from '@univerjs/preset-sheets-conditional-formatting/locales/en-US';
import '@univerjs/preset-sheets-conditional-formatting/lib/index.css';
import {UniverSheetsDataValidationPreset} from '@univerjs/preset-sheets-data-validation';
import DataValidationLocale from '@univerjs/preset-sheets-data-validation/locales/en-US';
import '@univerjs/preset-sheets-data-validation/lib/index.css';
import {UniverSheetsFindReplacePreset} from '@univerjs/preset-sheets-find-replace';
import FindReplaceLocale from '@univerjs/preset-sheets-find-replace/locales/en-US';
import '@univerjs/preset-sheets-find-replace/lib/index.css';
import {UniverSheetsDrawingPreset} from '@univerjs/preset-sheets-drawing';
import DrawingLocale from '@univerjs/preset-sheets-drawing/locales/en-US';
import '@univerjs/preset-sheets-drawing/lib/index.css';

export function engine() {
  const {univerAPI: api} = createUniver({
    locale:LocaleType.EN_US, locales:{[LocaleType.EN_US]:mergeLocales(CoreLocale,SortLocale,FilterLocale,ConditionalFormattingLocale,DataValidationLocale,FindReplaceLocale,DrawingLocale)},
    theme:defaultTheme,
    presets:[UniverSheetsCorePreset({container:'grid',
      // Drawing support is here for charts. Pictures aren't offered: Excel and Drive copies can't carry them yet.
      menu:{'sheet.menu.image':{hidden:true},'sheet.menu.worksheet-background-image':{hidden:true}}}),
      UniverSheetsSortPreset(),
      UniverSheetsFilterPreset(),
      UniverSheetsConditionalFormattingPreset(),
      UniverSheetsDataValidationPreset(),
      UniverSheetsFindReplacePreset(),
      UniverSheetsDrawingPreset()]
  });
  const sync = ()=>api.toggleDarkMode(document.documentElement.dataset.theme==='dark');
  const observer = new MutationObserver(sync);
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  sync();
  return api;
}
