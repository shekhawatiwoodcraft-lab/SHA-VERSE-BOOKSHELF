// src/server/app.ts
import express from "express";
import path10 from "path";
import crypto11 from "crypto";
import fs11 from "fs";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

// src/lib/ai/languages.ts
var SUPPORTED_LANGUAGES = [
  { code: "af", name: "Afrikaans", nativeName: "Afrikaans", dir: "ltr", previewPhrase: "Welkom by jou meertalige oudioboek-biblioteek." },
  { code: "sq", name: "Albanian", nativeName: "Shqip", dir: "ltr", previewPhrase: "Mir\xEB se vini n\xEB bibliotek\xEBn tuaj shum\xEBgjuh\xEBshe." },
  { code: "am", name: "Amharic", nativeName: "\u12A0\u121B\u122D\u129B", dir: "ltr", previewPhrase: "\u12A5\u1295\u12B3\u1295 \u12C8\u12F0 \u12E8\u12A5\u122D\u1235\u12CE \u12E8\u1218\u133D\u1210\u134D\u1275 \u1264\u1270-\u1218\u133B\u1215\u134D\u1275 \u1260\u12F0\u1205\u1293 \u1218\u1321\u1362" },
  { code: "ar", name: "Arabic", nativeName: "\u0627\u0644\u0639\u0631\u0628\u064A\u0629", dir: "rtl", previewPhrase: "\u0645\u0631\u062D\u0628\u0627\u064B \u0628\u0643\u0645 \u0641\u064A \u0645\u0643\u062A\u0628\u062A\u0643\u0645 \u0627\u0644\u0635\u0648\u062A\u064A\u0629 \u0627\u0644\u0630\u0643\u064A\u0629 \u0648\u0645\u062A\u0639\u062F\u062F\u0629 \u0627\u0644\u0644\u063A\u0627\u062A." },
  { code: "hy", name: "Armenian", nativeName: "\u0540\u0561\u0575\u0565\u0580\u0565\u0576", dir: "ltr", previewPhrase: "\u0532\u0561\u0580\u056B \u0563\u0561\u056C\u0578\u0582\u057D\u057F \u0571\u0565\u0580 \u0562\u0561\u0566\u0574\u0561\u056C\u0565\u0566\u0578\u0582 \u0563\u0580\u0561\u0564\u0561\u0580\u0561\u0576\u0589" },
  { code: "as", name: "Assamese", nativeName: "\u0985\u09B8\u09AE\u09C0\u09AF\u09BC\u09BE", dir: "ltr", previewPhrase: "\u0986\u09AA\u09CB\u09A8\u09BE\u09F0 \u09AC\u09B9\u09C1\u09AD\u09BE\u09B7\u09BF\u0995 \u09AA\u09C1\u09A5\u09BF\u09AD\u0981\u09F0\u09BE\u09B2\u09B2\u09C8 \u09B8\u09CD\u09AC\u09BE\u0997\u09A4\u09AE\u0964" },
  { code: "az", name: "Azerbaijani", nativeName: "Az\u0259rbaycan", dir: "ltr", previewPhrase: "\xC7oxdilli kitabxanan\u0131za xo\u015F g\u0259lmisiniz." },
  { code: "eu", name: "Basque", nativeName: "Euskara", dir: "ltr", previewPhrase: "Ongi etorri zure liburutegi eleaniztunera." },
  { code: "be", name: "Belarusian", nativeName: "\u0411\u0435\u043B\u0430\u0440\u0443\u0441\u043A\u0430\u044F", dir: "ltr", previewPhrase: "\u0421\u0430\u0440\u0434\u044D\u0447\u043D\u0430 \u0437\u0430\u043F\u0440\u0430\u0448\u0430\u0435\u043C \u0443 \u0432\u0430\u0448\u0443 \u0448\u043C\u0430\u0442\u043C\u043E\u045E\u043D\u0443\u044E \u0431\u0456\u0431\u043B\u0456\u044F\u0442\u044D\u043A\u0443." },
  { code: "bn", name: "Bengali", nativeName: "\u09AC\u09BE\u0982\u09B2\u09BE", dir: "ltr", previewPhrase: "\u0986\u09AA\u09A8\u09BE\u09B0 \u09AC\u09CD\u09AF\u0995\u09CD\u09A4\u09BF\u0997\u09A4 \u098F\u0986\u0987 \u0985\u09A1\u09BF\u0993\u09AC\u09C1\u0995 \u098F\u09AC\u0982 \u09AC\u09B9\u09C1\u09AD\u09BE\u09B7\u09BF\u0995 \u0997\u09CD\u09B0\u09A8\u09CD\u09A5\u09BE\u0997\u09BE\u09B0\u09C7 \u09B8\u09CD\u09AC\u09BE\u0997\u09A4\u09AE\u0964" },
  { code: "bs", name: "Bosnian", nativeName: "Bosanski", dir: "ltr", previewPhrase: "Dobrodo\u0161li u va\u0161u vi\u0161ejezi\u010Dnu biblioteku." },
  { code: "bg", name: "Bulgarian", nativeName: "\u0411\u044A\u043B\u0433\u0430\u0440\u0441\u043A\u0438", dir: "ltr", previewPhrase: "\u0414\u043E\u0431\u0440\u0435 \u0434\u043E\u0448\u043B\u0438 \u0432\u044A\u0432 \u0432\u0430\u0448\u0430\u0442\u0430 \u043C\u043D\u043E\u0433\u043E\u0435\u0437\u0438\u0447\u043D\u0430 \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0430." },
  { code: "my", name: "Burmese", nativeName: "\u1019\u103C\u1014\u103A\u1019\u102C\u1018\u102C\u101E\u102C", dir: "ltr", previewPhrase: "\u101E\u1004\u1037\u103A\u101B\u1032\u1037 \u1018\u102C\u101E\u102C\u1005\u1000\u102C\u1038\u1005\u102F\u1036 \u1005\u102C\u1000\u103C\u100A\u1037\u103A\u1010\u102D\u102F\u1000\u103A\u1019\u103E \u1000\u103C\u102D\u102F\u1006\u102D\u102F\u1015\u102B\u1010\u101A\u103A\u104B" },
  { code: "ca", name: "Catalan", nativeName: "Catal\xE0", dir: "ltr", previewPhrase: "Benvingut a la teva biblioteca multiling\xFCe." },
  { code: "zh", name: "Chinese (Simplified)", nativeName: "\u7B80\u4F53\u4E2D\u6587", dir: "ltr", previewPhrase: "\u6B22\u8FCE\u6765\u5230\u60A8\u7684\u667A\u80FD\u591A\u8BED\u8A00\u9605\u8BFB\u4E0E\u6709\u58F0\u4E66\u56FE\u4E66\u9986\u3002" },
  { code: "zh-tw", name: "Chinese (Traditional)", nativeName: "\u7E41\u9AD4\u4E2D\u6587", dir: "ltr", previewPhrase: "\u6B61\u8FCE\u4F86\u5230\u60A8\u7684\u667A\u6167\u591A\u8A9E\u8A00\u95B1\u8B80\u8207\u6709\u8072\u66F8\u5716\u66F8\u9928\u3002" },
  { code: "hr", name: "Croatian", nativeName: "Hrvatski", dir: "ltr", previewPhrase: "Dobrodo\u0161li u va\u0161u vi\u0161ejezi\u010Dnu knji\u017Enicu." },
  { code: "cs", name: "Czech", nativeName: "\u010Ce\u0161tina", dir: "ltr", previewPhrase: "V\xEDtejte ve sv\xE9 v\xEDcejazy\u010Dn\xE9 knihovn\u011B." },
  { code: "da", name: "Danish", nativeName: "Dansk", dir: "ltr", previewPhrase: "Velkommen til dit flersprogede lydbogsbibliotek." },
  { code: "nl", name: "Dutch", nativeName: "Nederlands", dir: "ltr", previewPhrase: "Welkom in uw meertalige lees- en luisterbibliotheek." },
  { code: "en", name: "English", nativeName: "English", dir: "ltr", previewPhrase: "Welcome to your personal AI audiobook and multilingual library." },
  { code: "et", name: "Estonian", nativeName: "Eesti", dir: "ltr", previewPhrase: "Tere tulemast oma mitmekeelsesse raamatukokku." },
  { code: "fil", name: "Filipino", nativeName: "Filipino", dir: "ltr", previewPhrase: "Maligayang pagdating sa iyong aklatang multilingguwal." },
  { code: "fi", name: "Finnish", nativeName: "Suomi", dir: "ltr", previewPhrase: "Tervetuloa monikieliseen \xE4\xE4nikirjakirjastoosi." },
  { code: "fr", name: "French", nativeName: "Fran\xE7ais", dir: "ltr", previewPhrase: "Bienvenue dans votre biblioth\xE8que multilingue et livre audio." },
  { code: "gl", name: "Galician", nativeName: "Galego", dir: "ltr", previewPhrase: "Benvido \xE1 t\xFAa biblioteca multiling\xFCe." },
  { code: "ka", name: "Georgian", nativeName: "\u10E5\u10D0\u10E0\u10D7\u10E3\u10DA\u10D8", dir: "ltr", previewPhrase: "\u10D9\u10D4\u10D7\u10D8\u10DA\u10D8 \u10D8\u10E7\u10DD\u10E1 \u10D7\u10E5\u10D5\u10D4\u10DC\u10D8 \u10DB\u10DD\u10D1\u10E0\u10EB\u10D0\u10DC\u10D4\u10D1\u10D0 \u10DB\u10E0\u10D0\u10D5\u10D0\u10DA\u10D4\u10DC\u10DD\u10D5\u10D0\u10DC \u10D1\u10D8\u10D1\u10DA\u10D8\u10DD\u10D7\u10D4\u10D9\u10D0\u10E8\u10D8." },
  { code: "de", name: "German", nativeName: "Deutsch", dir: "ltr", previewPhrase: "Willkommen in Ihrer mehrsprachigen H\xF6rbuch- und Lesebibliothek." },
  { code: "el", name: "Greek", nativeName: "\u0395\u03BB\u03BB\u03B7\u03BD\u03B9\u03BA\u03AC", dir: "ltr", previewPhrase: "\u039A\u03B1\u03BB\u03CE\u03C2 \u03AE\u03C1\u03B8\u03B1\u03C4\u03B5 \u03C3\u03C4\u03B7\u03BD \u03C0\u03BF\u03BB\u03C5\u03B3\u03BB\u03C9\u03C3\u03C3\u03B9\u03BA\u03AE \u03B2\u03B9\u03B2\u03BB\u03B9\u03BF\u03B8\u03AE\u03BA\u03B7 \u03C3\u03B1\u03C2." },
  { code: "gu", name: "Gujarati", nativeName: "\u0A97\u0AC1\u0A9C\u0AB0\u0ABE\u0AA4\u0AC0", dir: "ltr", previewPhrase: "\u0AA4\u0AAE\u0ABE\u0AB0\u0AC0 \u0AAC\u0AB9\u0AC1\u0AAD\u0ABE\u0AB7\u0AC0 \u0A91\u0AA1\u0ABF\u0AAF\u0ACB\u0AAC\u0AC1\u0A95 \u0AB2\u0ABE\u0A87\u0AAC\u0ACD\u0AB0\u0AC7\u0AB0\u0AC0\u0AAE\u0ABE\u0A82 \u0AB8\u0ACD\u0AB5\u0ABE\u0A97\u0AA4 \u0A9B\u0AC7." },
  { code: "ht", name: "Haitian Creole", nativeName: "Krey\xF2l Ayisyen", dir: "ltr", previewPhrase: "Byenveni nan bibliyot\xE8k miltileng ou a." },
  { code: "ha", name: "Hausa", nativeName: "Hausa", dir: "ltr", previewPhrase: "Barka da zuwa dakin karatu mai harsuna da yawa." },
  { code: "he", name: "Hebrew", nativeName: "\u05E2\u05D1\u05E8\u05D9\u05EA", dir: "rtl", previewPhrase: "\u05D1\u05E8\u05D5\u05DB\u05D9\u05DD \u05D4\u05D1\u05D0\u05D9\u05DD \u05DC\u05E1\u05E4\u05E8\u05D9\u05D9\u05EA \u05D4\u05E1\u05E4\u05E8\u05D9\u05DD \u05D5\u05D4\u05E9\u05DE\u05E2 \u05D4\u05E8\u05D1-\u05DC\u05E9\u05D5\u05E0\u05D9\u05EA \u05E9\u05DC\u05DB\u05DD." },
  { code: "hi", name: "Hindi", nativeName: "\u0939\u093F\u0928\u094D\u0926\u0940", dir: "ltr", previewPhrase: "\u0906\u092A\u0915\u0940 \u0935\u094D\u092F\u0915\u094D\u0924\u093F\u0917\u0924 \u090F\u0906\u0908 \u0911\u0921\u093F\u092F\u094B\u092C\u0941\u0915 \u0914\u0930 \u092C\u0939\u0941\u092D\u093E\u0937\u0940 \u0932\u093E\u0907\u092C\u094D\u0930\u0947\u0930\u0940 \u092E\u0947\u0902 \u0906\u092A\u0915\u093E \u0938\u094D\u0935\u093E\u0917\u0924 \u0939\u0948\u0964" },
  { code: "hu", name: "Hungarian", nativeName: "Magyar", dir: "ltr", previewPhrase: "\xDCdv\xF6z\xF6lj\xFCk a t\xF6bbnyelv\u0171 hangosk\xF6nyvt\xE1r\xE1ban." },
  { code: "is", name: "Icelandic", nativeName: "\xCDslenska", dir: "ltr", previewPhrase: "Velkomin \xED fj\xF6ltyngda b\xF3kasafni\xF0 \xFEitt." },
  { code: "ig", name: "Igbo", nativeName: "Igbo", dir: "ltr", previewPhrase: "Nn\u1ECD\u1ECD n'\u1ECDb\xE1 akw\u1EE5kw\u1ECD g\u1ECB nwere \u1ECDt\u1EE5t\u1EE5 as\u1EE5s\u1EE5." },
  { code: "id", name: "Indonesian", nativeName: "Bahasa Indonesia", dir: "ltr", previewPhrase: "Selamat datang di perpustakaan multibahasa dan buku audio Anda." },
  { code: "ga", name: "Irish", nativeName: "Gaeilge", dir: "ltr", previewPhrase: "F\xE1ilte chuig do leabharlann ilteangach." },
  { code: "it", name: "Italian", nativeName: "Italiano", dir: "ltr", previewPhrase: "Benvenuto nella tua biblioteca multilingue e audiolibro." },
  { code: "ja", name: "Japanese", nativeName: "\u65E5\u672C\u8A9E", dir: "ltr", previewPhrase: "\u591A\u8A00\u8A9E\u8AAD\u66F8\u3068\u81EA\u7136\u306AAI\u30AA\u30FC\u30C7\u30A3\u30AA\u30D6\u30C3\u30AF\u306E\u56F3\u66F8\u9928\u3078\u3088\u3046\u3053\u305D\u3002" },
  { code: "jv", name: "Javanese", nativeName: "Basa Jawa", dir: "ltr", previewPhrase: "Sugeng rawuh ing perpustakaan multibasa panjenengan." },
  { code: "kn", name: "Kannada", nativeName: "\u0C95\u0CA8\u0CCD\u0CA8\u0CA1", dir: "ltr", previewPhrase: "\u0CA8\u0CBF\u0CAE\u0CCD\u0CAE \u0CAC\u0CB9\u0CC1\u0CAD\u0CBE\u0CB7\u0CBE \u0C86\u0CA1\u0CBF\u0CAF\u0CCB\u0CAC\u0CC1\u0C95\u0CCD \u0C97\u0CCD\u0CB0\u0C82\u0CA5\u0CBE\u0CB2\u0CAF\u0C95\u0CCD\u0C95\u0CC6 \u0CB8\u0CCD\u0CB5\u0CBE\u0C97\u0CA4." },
  { code: "kk", name: "Kazakh", nativeName: "\u049A\u0430\u0437\u0430\u049B\u0448\u0430", dir: "ltr", previewPhrase: "\u041A\u04E9\u043F\u0442\u0456\u043B\u0434\u0456 \u043A\u0456\u0442\u0430\u043F\u0445\u0430\u043D\u0430\u04A3\u044B\u0437\u0493\u0430 \u049B\u043E\u0448 \u043A\u0435\u043B\u0434\u0456\u04A3\u0456\u0437." },
  { code: "km", name: "Khmer", nativeName: "\u1781\u17D2\u1798\u17C2\u179A", dir: "ltr", previewPhrase: "\u179F\u17BC\u1798\u179F\u17D2\u179C\u17B6\u1782\u1798\u1793\u17CD\u1798\u1780\u1780\u17B6\u1793\u17CB\u1794\u178E\u17D2\u178E\u17B6\u179B\u17D0\u1799\u1796\u17A0\u17BB\u1797\u17B6\u179F\u17B6\u179A\u1794\u179F\u17CB\u17A2\u17D2\u1793\u1780\u17D4" },
  { code: "ko", name: "Korean", nativeName: "\uD55C\uAD6D\uC5B4", dir: "ltr", previewPhrase: "\uC790\uC5F0\uC2A4\uB7EC\uC6B4 AI \uC624\uB514\uC624\uBD81\uACFC \uB2E4\uAD6D\uC5B4 \uB3C5\uC11C \uC11C\uC7AC\uC5D0 \uC624\uC2E0 \uAC83\uC744 \uD658\uC601\uD569\uB2C8\uB2E4." },
  { code: "ku", name: "Kurdish", nativeName: "\u06A9\u0648\u0631\u062F\u06CC", dir: "rtl", previewPhrase: "\u0628\u06D5\u062E\u06CE\u0631\u0628\u06CE\u0646 \u0628\u06C6 \u06A9\u062A\u06CE\u0628\u062E\u0627\u0646\u06D5\u06CC \u0641\u0631\u06D5\u0632\u0645\u0627\u0646\u06CC\u062A\u0627\u0646." },
  { code: "ky", name: "Kyrgyz", nativeName: "\u041A\u044B\u0440\u0433\u044B\u0437\u0447\u0430", dir: "ltr", previewPhrase: "\u041A\u04E9\u043F \u0442\u0438\u043B\u0434\u04AF\u04AF \u043A\u0438\u0442\u0435\u043F\u043A\u0430\u043D\u0430\u04A3\u044B\u0437\u0433\u0430 \u043A\u043E\u0448 \u043A\u0435\u043B\u0438\u04A3\u0438\u0437." },
  { code: "lo", name: "Lao", nativeName: "\u0EA5\u0EB2\u0EA7", dir: "ltr", previewPhrase: "\u0E8D\u0EB4\u0E99\u0E94\u0EB5\u0E95\u0EC9\u0EAD\u0E99\u0EAE\u0EB1\u0E9A\u0EAA\u0EB9\u0EC8\u0EAB\u0EC9\u0EAD\u0E87\u0EAA\u0EB0\u0EDD\u0EB8\u0E94\u0EAB\u0EBC\u0EB2\u0E8D\u0E9E\u0EB2\u0EAA\u0EB2\u0E82\u0EAD\u0E87\u0E97\u0EC8\u0EB2\u0E99." },
  { code: "la", name: "Latin", nativeName: "Latina", dir: "ltr", previewPhrase: "Salve in bibliothecam tuam multilinguem." },
  { code: "lv", name: "Latvian", nativeName: "Latvie\u0161u", dir: "ltr", previewPhrase: "Laipni l\u016Bdzam j\u016Bsu daudzvalodu bibliot\u0113k\u0101." },
  { code: "lt", name: "Lithuanian", nativeName: "Lietuvi\u0173", dir: "ltr", previewPhrase: "Sveiki atvyk\u0119 \u012F savo daugiakalb\u0119 bibliotek\u0105." },
  { code: "mk", name: "Macedonian", nativeName: "\u041C\u0430\u043A\u0435\u0434\u043E\u043D\u0441\u043A\u0438", dir: "ltr", previewPhrase: "\u0414\u043E\u0431\u0440\u0435\u0434\u043E\u0458\u0434\u043E\u0432\u0442\u0435 \u0432\u043E \u0432\u0430\u0448\u0430\u0442\u0430 \u043F\u043E\u0432\u0435\u045C\u0435\u0458\u0430\u0437\u0438\u0447\u043D\u0430 \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0430." },
  { code: "ms", name: "Malay", nativeName: "Bahasa Melayu", dir: "ltr", previewPhrase: "Selamat datang ke perpustakaan berbilang bahasa anda." },
  { code: "ml", name: "Malayalam", nativeName: "\u0D2E\u0D32\u0D2F\u0D3E\u0D33\u0D02", dir: "ltr", previewPhrase: "\u0D28\u0D3F\u0D19\u0D4D\u0D19\u0D33\u0D41\u0D1F\u0D46 \u0D2C\u0D39\u0D41\u0D2D\u0D3E\u0D37\u0D3E \u0D13\u0D21\u0D3F\u0D2F\u0D4B\u0D2C\u0D41\u0D15\u0D4D\u0D15\u0D4D \u0D32\u0D48\u0D2C\u0D4D\u0D30\u0D31\u0D3F\u0D2F\u0D3F\u0D32\u0D47\u0D15\u0D4D\u0D15\u0D4D \u0D38\u0D4D\u0D35\u0D3E\u0D17\u0D24\u0D02." },
  { code: "mt", name: "Maltese", nativeName: "Malti", dir: "ltr", previewPhrase: "Mer\u0127ba fil-librerija multilingwi tieg\u0127ek." },
  { code: "mi", name: "Maori", nativeName: "Te Reo M\u0101ori", dir: "ltr", previewPhrase: "Nau mai ki t\u014D whare pukapuka reo maha." },
  { code: "mr", name: "Marathi", nativeName: "\u092E\u0930\u093E\u0920\u0940", dir: "ltr", previewPhrase: "\u0924\u0941\u092E\u091A\u094D\u092F\u093E \u092C\u0939\u0941\u092D\u093E\u0937\u093F\u0915 \u0911\u0921\u093F\u0913\u092C\u0941\u0915 \u0917\u094D\u0930\u0902\u0925\u093E\u0932\u092F\u093E\u0924 \u0938\u094D\u0935\u093E\u0917\u0924 \u0906\u0939\u0947." },
  { code: "mn", name: "Mongolian", nativeName: "\u041C\u043E\u043D\u0433\u043E\u043B", dir: "ltr", previewPhrase: "\u041E\u043B\u043E\u043D \u0445\u044D\u043B\u043D\u0438\u0439 \u043D\u043E\u043C\u044B\u043D \u0441\u0430\u043D\u0434 \u0442\u0430\u0432\u0442\u0430\u0439 \u043C\u043E\u0440\u0438\u043B." },
  { code: "ne", name: "Nepali", nativeName: "\u0928\u0947\u092A\u093E\u0932\u0940", dir: "ltr", previewPhrase: "\u0924\u092A\u093E\u0908\u0902\u0915\u094B \u092C\u0939\u0941\u092D\u093E\u0937\u0940 \u0905\u0921\u093F\u092F\u094B\u092C\u0941\u0915 \u092A\u0941\u0938\u094D\u0924\u0915\u093E\u0932\u092F\u092E\u093E \u0938\u094D\u0935\u093E\u0917\u0924 \u091B\u0964" },
  { code: "no", name: "Norwegian", nativeName: "Norsk", dir: "ltr", previewPhrase: "Velkommen til ditt flerspr\xE5klige lydbokbibliotek." },
  { code: "or", name: "Odia", nativeName: "\u0B13\u0B21\u0B3C\u0B3F\u0B06", dir: "ltr", previewPhrase: "\u0B06\u0B2A\u0B23\u0B19\u0B4D\u0B15 \u0B2C\u0B39\u0B41\u0B2D\u0B3E\u0B37\u0B40 \u0B05\u0B21\u0B3F\u0B13\u0B2C\u0B41\u0B15\u0B4D \u0B32\u0B3E\u0B07\u0B2C\u0B4D\u0B30\u0B47\u0B30\u0B40\u0B15\u0B41 \u0B38\u0B4D\u0B71\u0B3E\u0B17\u0B24\u0964" },
  { code: "ps", name: "Pashto", nativeName: "\u067E\u069A\u062A\u0648", dir: "rtl", previewPhrase: "\u0633\u062A\u0627\u0633\u0648 \u0685\u0648 \u0698\u0628\u0646\u064A \u06A9\u062A\u0627\u0628\u062A\u0648\u0646 \u062A\u0647 \u069A\u0647 \u0631\u0627\u063A\u0644\u0627\u0633\u062A." },
  { code: "fa", name: "Persian", nativeName: "\u0641\u0627\u0631\u0633\u06CC", dir: "rtl", previewPhrase: "\u0628\u0647 \u06A9\u062A\u0627\u0628\u062E\u0627\u0646\u0647 \u0686\u0646\u062F\u0632\u0628\u0627\u0646\u0647 \u0648 \u06A9\u062A\u0627\u0628 \u0635\u0648\u062A\u06CC \u0647\u0648\u0634\u0645\u0646\u062F \u062E\u0648\u062F \u062E\u0648\u0634 \u0622\u0645\u062F\u06CC\u062F." },
  { code: "pl", name: "Polish", nativeName: "Polski", dir: "ltr", previewPhrase: "Witamy w Twojej wieloj\u0119zycznej bibliotece audiobook\xF3w." },
  { code: "pt", name: "Portuguese", nativeName: "Portugu\xEAs", dir: "ltr", previewPhrase: "Bem-vindo \xE0 sua biblioteca multil\xEDngue e audiolivro com voz natural." },
  { code: "pa", name: "Punjabi", nativeName: "\u0A2A\u0A70\u0A1C\u0A3E\u0A2C\u0A40", dir: "ltr", previewPhrase: "\u0A24\u0A41\u0A39\u0A3E\u0A21\u0A40 \u0A2C\u0A39\u0A41-\u0A2D\u0A3E\u0A38\u0A3C\u0A3E\u0A08 \u0A06\u0A21\u0A40\u0A13\u0A2C\u0A41\u0A71\u0A15 \u0A32\u0A3E\u0A07\u0A2C\u0A4D\u0A30\u0A47\u0A30\u0A40 \u0A35\u0A3F\u0A71\u0A1A \u0A1C\u0A40 \u0A06\u0A07\u0A06\u0A02 \u0A28\u0A42\u0A70\u0964" },
  { code: "ro", name: "Romanian", nativeName: "Rom\xE2n\u0103", dir: "ltr", previewPhrase: "Bun venit \xEEn biblioteca ta multilingv\u0103 de c\u0103r\u021Bi audio." },
  { code: "ru", name: "Russian", nativeName: "\u0420\u0443\u0441\u0441\u043A\u0438\u0439", dir: "ltr", previewPhrase: "\u0414\u043E\u0431\u0440\u043E \u043F\u043E\u0436\u0430\u043B\u043E\u0432\u0430\u0442\u044C \u0432 \u0432\u0430\u0448\u0443 \u043C\u043D\u043E\u0433\u043E\u044F\u0437\u044B\u0447\u043D\u0443\u044E \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0443 \u0438 \u0430\u0443\u0434\u0438\u043E\u043A\u043D\u0438\u0433\u0443." },
  { code: "sa", name: "Sanskrit", nativeName: "\u0938\u0902\u0938\u094D\u0915\u0943\u0924\u092E\u094D", dir: "ltr", previewPhrase: "\u092D\u0935\u0924\u0903 \u092C\u0939\u0941\u092D\u093E\u0937\u093F\u0915\u092A\u0941\u0938\u094D\u0924\u0915\u093E\u0932\u092F\u0947 \u0938\u094D\u0935\u093E\u0917\u0924\u092E\u094D \u0905\u0938\u094D\u0924\u093F\u0964" },
  { code: "sr", name: "Serbian", nativeName: "\u0421\u0440\u043F\u0441\u043A\u0438", dir: "ltr", previewPhrase: "\u0414\u043E\u0431\u0440\u043E\u0434\u043E\u0448\u043B\u0438 \u0443 \u0432\u0430\u0448\u0443 \u0432\u0438\u0448\u0435\u0458\u0435\u0437\u0438\u0447\u043D\u0443 \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0443." },
  { code: "sd", name: "Sindhi", nativeName: "\u0633\u0646\u068C\u064A", dir: "rtl", previewPhrase: "\u062A\u0648\u0647\u0627\u0646 \u062C\u064A \u06AF\u0647\u06BB-\u0644\u0633\u0627\u0646\u064A \u0622\u068A\u064A\u0648 \u0628\u06AA \u0644\u0627\u0626\u0628\u0631\u064A\u0631\u064A \u06FE \u0680\u0644\u064A\u06AA\u0627\u0631." },
  { code: "si", name: "Sinhala", nativeName: "\u0DC3\u0DD2\u0D82\u0DC4\u0DBD", dir: "ltr", previewPhrase: "\u0D94\u0DB6\u0DDA \u0DB6\u0DC4\u0DD4\u0DB7\u0DCF\u0DC2\u0DCF \u0DC1\u0DCA\u200D\u0DBB\u0DC0\u0DCA\u200D\u0DBA \u0DB4\u0DD4\u0DC3\u0DCA\u0DAD\u0D9A\u0DCF\u0DBD\u0DBA\u0DA7 \u0DC3\u0DCF\u0DAF\u0DBB\u0DBA\u0DD9\u0DB1\u0DCA \u0DB4\u0DD2\u0DC5\u0DD2\u0D9C\u0DB1\u0DD2\u0DB8\u0DD4." },
  { code: "sk", name: "Slovak", nativeName: "Sloven\u010Dina", dir: "ltr", previewPhrase: "Vitajte vo svojej viacjazy\u010Dnej audiokni\u017Enici." },
  { code: "sl", name: "Slovenian", nativeName: "Sloven\u0161\u010Dina", dir: "ltr", previewPhrase: "Dobrodo\u0161li v va\u0161i ve\u010Djezi\u010Dni knji\u017Enici." },
  { code: "so", name: "Somali", nativeName: "Soomaali", dir: "ltr", previewPhrase: "Ku soo dhowow maktabaddaada luuqadaha badan." },
  { code: "es", name: "Spanish", nativeName: "Espa\xF1ol", dir: "ltr", previewPhrase: "Bienvenido a tu biblioteca multiling\xFCe y audiolibro con voz natural." },
  { code: "su", name: "Sundanese", nativeName: "Basa Sunda", dir: "ltr", previewPhrase: "Wilujeng sumping di perpustakaan multibasa anjeun." },
  { code: "sw", name: "Swahili", nativeName: "Kiswahili", dir: "ltr", previewPhrase: "Karibu kwenye maktaba yako ya lugha nyingi." },
  { code: "sv", name: "Swedish", nativeName: "Svenska", dir: "ltr", previewPhrase: "V\xE4lkommen till ditt flerspr\xE5kiga ljudboksbibliotek." },
  { code: "ta", name: "Tamil", nativeName: "\u0BA4\u0BAE\u0BBF\u0BB4\u0BCD", dir: "ltr", previewPhrase: "\u0B89\u0B99\u0BCD\u0B95\u0BB3\u0BCD \u0BAA\u0BA9\u0BCD\u0BAE\u0BCA\u0BB4\u0BBF \u0B92\u0BB2\u0BBF\u0BAA\u0BCD\u0BAA\u0BC1\u0BA4\u0BCD\u0BA4\u0B95 \u0BA8\u0BC2\u0BB2\u0B95\u0BA4\u0BCD\u0BA4\u0BBF\u0BB1\u0BCD\u0B95\u0BC1 \u0BA8\u0BB2\u0BCD\u0BB5\u0BB0\u0BB5\u0BC1." },
  { code: "te", name: "Telugu", nativeName: "\u0C24\u0C46\u0C32\u0C41\u0C17\u0C41", dir: "ltr", previewPhrase: "\u0C2E\u0C40 \u0C2C\u0C39\u0C41\u0C2D\u0C3E\u0C37\u0C3E \u0C06\u0C21\u0C3F\u0C2F\u0C4B\u0C2C\u0C41\u0C15\u0C4D \u0C32\u0C48\u0C2C\u0C4D\u0C30\u0C30\u0C40\u0C15\u0C3F \u0C38\u0C4D\u0C35\u0C3E\u0C17\u0C24\u0C02." },
  { code: "th", name: "Thai", nativeName: "\u0E44\u0E17\u0E22", dir: "ltr", previewPhrase: "\u0E22\u0E34\u0E19\u0E14\u0E35\u0E15\u0E49\u0E2D\u0E19\u0E23\u0E31\u0E1A\u0E2A\u0E39\u0E48\u0E2B\u0E49\u0E2D\u0E07\u0E2A\u0E21\u0E38\u0E14\u0E2B\u0E19\u0E31\u0E07\u0E2A\u0E37\u0E2D\u0E40\u0E2A\u0E35\u0E22\u0E07\u0E2B\u0E25\u0E32\u0E22\u0E20\u0E32\u0E29\u0E32\u0E02\u0E2D\u0E07\u0E04\u0E38\u0E13" },
  { code: "tr", name: "Turkish", nativeName: "T\xFCrk\xE7e", dir: "ltr", previewPhrase: "\xC7ok dilli okuma ve yapay zeka sesli kitap k\xFCt\xFCphanenize ho\u015F geldiniz." },
  { code: "uk", name: "Ukrainian", nativeName: "\u0423\u043A\u0440\u0430\u0457\u043D\u0441\u044C\u043A\u0430", dir: "ltr", previewPhrase: "\u041B\u0430\u0441\u043A\u0430\u0432\u043E \u043F\u0440\u043E\u0441\u0438\u043C\u043E \u0434\u043E \u0432\u0430\u0448\u043E\u0457 \u0431\u0430\u0433\u0430\u0442\u043E\u043C\u043E\u0432\u043D\u043E\u0457 \u0431\u0456\u0431\u043B\u0456\u043E\u0442\u0435\u043A\u0438." },
  { code: "ur", name: "Urdu", nativeName: "\u0627\u0631\u062F\u0648", dir: "rtl", previewPhrase: "\u0622\u067E \u06A9\u06CC \u0630\u0627\u062A\u06CC \u0627\u06D2 \u0622\u0626\u06CC \u0622\u0688\u06CC\u0648 \u0628\u06A9 \u0627\u0648\u0631 \u06A9\u062B\u06CC\u0631 \u0644\u0633\u0627\u0646\u06CC \u0644\u0627\u0626\u0628\u0631\u06CC\u0631\u06CC \u0645\u06CC\u06BA \u062E\u0648\u0634 \u0622\u0645\u062F\u06CC\u062F\u06D4" },
  { code: "uz", name: "Uzbek", nativeName: "O\u02BBzbekcha", dir: "ltr", previewPhrase: "Ko\u02BBp tilli kutubxonangizga xush kelibsiz." },
  { code: "vi", name: "Vietnamese", nativeName: "Ti\u1EBFng Vi\u1EC7t", dir: "ltr", previewPhrase: "Ch\xE0o m\u1EEBng \u0111\u1EBFn v\u1EDBi th\u01B0 vi\u1EC7n s\xE1ch n\xF3i \u0111a ng\xF4n ng\u1EEF c\u1EE7a b\u1EA1n." },
  { code: "cy", name: "Welsh", nativeName: "Cymraeg", dir: "ltr", previewPhrase: "Croeso i'ch llyfrgell amlieithog." },
  { code: "xh", name: "Xhosa", nativeName: "isiXhosa", dir: "ltr", previewPhrase: "Wamkelekile kwithala leencwadi leelwimi ezininzi." },
  { code: "yi", name: "Yiddish", nativeName: "\u05D9\u05D9\u05B4\u05D3\u05D9\u05E9", dir: "rtl", previewPhrase: "\u05D1\u05E8\u05D5\u05DB\u05D9\u05DD \u05D4\u05D1\u05D0\u05D9\u05DD \u05E6\u05D5 \u05D0\u05F2\u05B7\u05E2\u05E8 \u05E4\u05BF\u05D9\u05DC\u05E9\u05E4\u05BC\u05E8\u05D0\u05B7\u05DB\u05D9\u05E7\u05E2\u05E8 \u05D1\u05D9\u05D1\u05DC\u05D9\u05D0\u05B8\u05D8\u05E2\u05E7." },
  { code: "yo", name: "Yoruba", nativeName: "Yor\xF9b\xE1", dir: "ltr", previewPhrase: "K\xE1\xE0b\u1ECD\u0300 s\xED il\xE9-\xECw\xE9 ol\xF3h\xF9n \u1ECD\u0300p\u1ECD\u0300 \xE8d\xE8 r\u1EB9." },
  { code: "zu", name: "Zulu", nativeName: "isiZulu", dir: "ltr", previewPhrase: "Siyakwamukela emtapweni wakho wezincwadi eziningi." }
];
var VOICE_LIBRARY = [
  {
    id: "Kore",
    name: "Kore",
    genderPresentation: "Feminine",
    timbre: "Warm, balanced, crystal-clear",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Fiction, biographies, everyday reading",
    exampleText: "Morning light spilled across the quiet valley as the first pages turned.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Charon",
    name: "Charon",
    genderPresentation: "Masculine",
    timbre: "Deep, steady, authoritative",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "History, philosophy, non-fiction",
    exampleText: "Across centuries of exploration, every landmark began with a single voyage.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Zephyr",
    name: "Zephyr",
    genderPresentation: "Feminine",
    timbre: "Bright, gentle, soothing",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Evening reading, poetry, calm prose",
    exampleText: "Soft wind moved through the cedar branches while the harbor fell asleep.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Puck",
    name: "Puck",
    genderPresentation: "Masculine",
    timbre: "Crisp, upbeat, conversational",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Dialogue, modern essays, fast pacing",
    exampleText: "If you listen closely, every street corner in this city hides an untold story.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Fenrir",
    name: "Fenrir",
    genderPresentation: "Masculine",
    timbre: "Rich, dramatic, resonant",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Epic storytelling, thrillers, classics",
    exampleText: "The iron gate echoed once, and silence claimed the mountain pass.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Aoede",
    name: "Aoede",
    genderPresentation: "Feminine",
    timbre: "Breezy, lyrical, expressive",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Literary novels, memoirs, essays",
    exampleText: "She remembered the scent of rain on warm stone before the letter arrived.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Leda",
    name: "Leda",
    genderPresentation: "Feminine",
    timbre: "Youthful, vivid, energetic",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Young adult, adventure, lively narration",
    exampleText: "Step onto the deck now\u2014the tide is rising faster than the charts predicted.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Orus",
    name: "Orus",
    genderPresentation: "Masculine",
    timbre: "Calm, firm, grounded",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Science, leadership, analytical books",
    exampleText: "Clear principles outlast trends because they rest on careful observation.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Callirrhoe",
    name: "Callirrhoe",
    genderPresentation: "Feminine",
    timbre: "Easy-going, melodic, warm",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Travelogues, cozy mysteries, cultural stories",
    exampleText: "Lanterns reflected on the canal as music drifted from the open courtyard.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Autonoe",
    name: "Autonoe",
    genderPresentation: "Feminine",
    timbre: "Poised, bright, articulate",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Biographies, journalism, academic prose",
    exampleText: "Every discovery begins when someone questions what everyone else assumes.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Enceladus",
    name: "Enceladus",
    genderPresentation: "Masculine",
    timbre: "Soft-spoken, intimate, reflective",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Late-night fiction, letters, journals",
    exampleText: "By midnight, the cabin lamp was the only star visible from the ridge.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Iapetus",
    name: "Iapetus",
    genderPresentation: "Masculine",
    timbre: "Clean, crisp, documentary clarity",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Textbooks, technical guides, economics",
    exampleText: "Notice how three small variables reshape the outcome of the entire system.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Umbriel",
    name: "Umbriel",
    genderPresentation: "Masculine",
    timbre: "Relaxed, thoughtful, unhurried",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Philosophy, slow classics, reflections",
    exampleText: "Patience turns ordinary afternoons into memories worth keeping.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Algieba",
    name: "Algieba",
    genderPresentation: "Masculine",
    timbre: "Smooth, velvet studio cadence",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Drama, historical fiction, audiobooks",
    exampleText: "No one spoke a word until the clock struck seven across the square.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Despina",
    name: "Despina",
    genderPresentation: "Feminine",
    timbre: "Graceful, gentle, comforting",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Wellness, folklore, bedtime reading",
    exampleText: "Breathe slowly and picture a quiet garden overlooking the sea.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Erinome",
    name: "Erinome",
    genderPresentation: "Feminine",
    timbre: "Clear, focused, measured diction",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Education, study notes, essays",
    exampleText: "Before solving the puzzle, examine each clue in the order it appeared.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Algenib",
    name: "Algenib",
    genderPresentation: "Masculine",
    timbre: "Seasoned, textured, characterful",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "Mystery, adventure, sea tales",
    exampleText: "Old maps never lied\u2014they simply left room for courage.",
    provider: "gemini-3.8-tts"
  },
  {
    id: "Sulafat",
    name: "Sulafat",
    genderPresentation: "Feminine",
    timbre: "Radiant, inviting, storytelling warmth",
    accentNote: "Adapts naturally across supported languages",
    recommendedFor: "World literature, family sagas, short stories",
    exampleText: "Gather close, because this chapter begins where every road meets the river.",
    provider: "gemini-3.8-tts"
  }
];
var NARRATION_STYLES = [
  {
    id: "natural",
    label: "Natural",
    promptHint: "Natural, warm, unhurried human audiobook reading with smooth pauses"
  },
  {
    id: "narrator",
    label: "Professional Narrator",
    promptHint: "Polished, articulate studio audiobook narrator with clear diction"
  },
  {
    id: "calm",
    label: "Calm",
    promptHint: "Gentle, calm, soothing bedtime-friendly reading pace"
  },
  {
    id: "conversational",
    label: "Conversational",
    promptHint: "Friendly, relatable, conversational reading tone"
  },
  {
    id: "educational",
    label: "Educational",
    promptHint: "Measured, clear instructional tone for study and comprehension"
  },
  {
    id: "storytelling",
    label: "Storytelling",
    promptHint: "Engaging literary storyteller with natural emotional phrasing"
  },
  {
    id: "expressive",
    label: "Expressive",
    promptHint: "Dynamic, expressive narration respecting punctuation and dialogue"
  }
];
var RTL_CODES = /* @__PURE__ */ new Set(["ar", "fa", "he", "ku", "ps", "sd", "ug", "ur", "yi"]);
function getLanguageMeta(code) {
  const raw = (code || "en").trim().toLowerCase();
  const exact = SUPPORTED_LANGUAGES.find((l) => l.code === raw);
  if (exact) return exact;
  const normalized = raw.split(/[-_]/)[0];
  return SUPPORTED_LANGUAGES.find((l) => l.code === normalized) ?? {
    code: normalized || "en",
    name: normalized ? normalized.toUpperCase() : "English",
    nativeName: normalized ? normalized.toUpperCase() : "English",
    dir: RTL_CODES.has(normalized) ? "rtl" : "ltr",
    previewPhrase: SUPPORTED_LANGUAGES.find((l) => l.code === "en").previewPhrase
  };
}

// src/lib/ai/segments.ts
function parseModelJson(rawText) {
  const cleaned = String(rawText || "{}").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  return JSON.parse(cleaned || "{}");
}
function detectDialogueParts(text) {
  const quoteRe = /(["“«「『])([^"”»」』]{8,})(["”»」』])/g;
  const parts = [];
  let cursor = 0;
  let match;
  while ((match = quoteRe.exec(text)) !== null) {
    const before = text.slice(cursor, match.index).trim();
    if (before) {
      parts.push({ speaker: "Narrator", text: before });
    }
    const quoteText = `${match[1]}${match[2]}${match[3]}`.trim();
    if (quoteText) {
      parts.push({ speaker: "Speaker", text: quoteText });
    }
    cursor = match.index + match[0].length;
  }
  const after = text.slice(cursor).trim();
  if (after) {
    parts.push({ speaker: "Narrator", text: after });
  }
  if (!parts.some((p) => p.speaker === "Speaker")) {
    return [{ speaker: "Narrator", text: text.trim() }];
  }
  return parts;
}
function validateTranslationBatch(sourceBlocks, translatedItems) {
  if (!Array.isArray(translatedItems)) {
    return { valid: false, map: {}, error: "Invalid translation response format." };
  }
  const byId = /* @__PURE__ */ new Map();
  for (const item of translatedItems) {
    if (!item || typeof item.id !== "string" || typeof item.translatedText !== "string") continue;
    byId.set(item.id.trim(), item.translatedText.trim());
  }
  const map = {};
  for (const src of sourceBlocks) {
    const translated = byId.get(src.id.trim());
    if (src.text.trim().length > 0 && (!translated || translated.length === 0)) {
      return {
        valid: false,
        map: {},
        error: `Missing translated text for segment ${src.id}.`
      };
    }
    map[src.id] = translated ?? src.text;
  }
  return { valid: true, map };
}

// src/lib/ai/freeTranslate.ts
function detectScriptLanguage(sampleText) {
  const sample = (sampleText || "").trim();
  if (!sample) return { languageCode: "en", confidence: 0.5 };
  const counts = [
    { code: "hi", regex: /[\u0900-\u097F]/g },
    // Devanagari
    { code: "bn", regex: /[\u0980-\u09FF]/g },
    // Bengali
    { code: "pa", regex: /[\u0A00-\u0A7F]/g },
    // Gurmukhi
    { code: "gu", regex: /[\u0A80-\u0AFF]/g },
    // Gujarati
    { code: "ta", regex: /[\u0B80-\u0BFF]/g },
    // Tamil
    { code: "te", regex: /[\u0C00-\u0C7F]/g },
    // Telugu
    { code: "kn", regex: /[\u0C80-\u0CFF]/g },
    // Kannada
    { code: "ml", regex: /[\u0D00-\u0D7F]/g },
    // Malayalam
    { code: "th", regex: /[\u0E00-\u0E7F]/g },
    // Thai
    { code: "ja", regex: /[\u3040-\u30FF]/g },
    // Hiragana/Katakana
    { code: "ko", regex: /[\uAC00-\uD7AF\u1100-\u11FF]/g },
    // Hangul
    { code: "zh", regex: /[\u4E00-\u9FFF]/g },
    // CJK Han
    { code: "ru", regex: /[\u0400-\u04FF]/g },
    // Cyrillic
    { code: "el", regex: /[\u0370-\u03FF]/g },
    // Greek
    { code: "he", regex: /[\u0590-\u05FF]/g }
    // Hebrew
  ];
  const arabicMatches = sample.match(/[\u0600-\u06FF\u0750-\u077F]/g);
  if (arabicMatches && arabicMatches.length >= 4) {
    const urduHints = sample.match(/[ٹڈڑئےہپچژگکں]/g);
    if (urduHints && urduHints.length >= 2) {
      return { languageCode: "ur", confidence: 0.9 };
    }
    const persianHints = sample.match(/[پچژگک]/g);
    if (persianHints && persianHints.length >= 2) {
      return { languageCode: "fa", confidence: 0.85 };
    }
    return { languageCode: "ar", confidence: 0.88 };
  }
  let bestCode = "en";
  let bestCount = 0;
  for (const entry of counts) {
    const m = sample.match(entry.regex);
    const n = m ? m.length : 0;
    if (n > bestCount) {
      bestCount = n;
      bestCode = entry.code;
    }
  }
  if (bestCount >= 3) {
    return { languageCode: bestCode, confidence: 0.9 };
  }
  const lower = sample.toLowerCase();
  if (/[ñ¿¡]/.test(lower) || /\b(que|para|como|pero|libro|capítulo)\b/.test(lower)) {
    return { languageCode: "es", confidence: 0.72 };
  }
  if (/[çœæ]/.test(lower) || /\b(dans|avec|pour|mais|livre|chapitre)\b/.test(lower)) {
    return { languageCode: "fr", confidence: 0.72 };
  }
  if (/[äöüß]/.test(lower) || /\b(und|der|die|das|nicht|kapitel)\b/.test(lower)) {
    return { languageCode: "de", confidence: 0.72 };
  }
  return { languageCode: "en", confidence: 0.8 };
}
function chunkTextForFreeTranslate(text, maxChars = 1400) {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  const chunks = [];
  let cursor = 0;
  while (cursor < clean.length) {
    if (cursor + maxChars >= clean.length) {
      chunks.push(clean.slice(cursor).trim());
      break;
    }
    const slice = clean.slice(cursor, cursor + maxChars);
    let splitAt = Math.max(
      slice.lastIndexOf(". "),
      slice.lastIndexOf("\u0964 "),
      slice.lastIndexOf("\u061F "),
      slice.lastIndexOf("! "),
      slice.lastIndexOf("? "),
      slice.lastIndexOf("\n")
    );
    if (splitAt < maxChars * 0.45) {
      splitAt = slice.lastIndexOf(" ");
    }
    if (splitAt < maxChars * 0.25) {
      splitAt = maxChars;
    } else {
      splitAt += 1;
    }
    const piece = clean.slice(cursor, cursor + splitAt).trim();
    if (piece) chunks.push(piece);
    cursor += splitAt;
  }
  return chunks;
}
function toProviderLangCode(code) {
  const normalized = getLanguageMeta(code).code;
  if (normalized === "zh") return "zh-CN";
  if (normalized === "he") return "iw";
  if (normalized === "jv") return "jw";
  return normalized;
}
async function fetchWithTimeout(url, timeoutMs = 9e3) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: {
        "User-Agent": "Sha-Verse-Bookshelf/1.0"
      },
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}
async function translateSingleTextFreeGtx(params) {
  const sl = params.sourceLanguage && params.sourceLanguage !== "auto" ? toProviderLangCode(params.sourceLanguage) : "auto";
  const tl = toProviderLangCode(params.targetLanguage);
  const chunks = chunkTextForFreeTranslate(params.text, 1400);
  if (chunks.length === 0) {
    return { translatedText: "", detectedSource: sl === "auto" ? "en" : sl };
  }
  const outParts = [];
  let detected = sl === "auto" ? "en" : sl;
  for (const chunk of chunks) {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&dt=t&q=${encodeURIComponent(chunk)}`;
    const resp = await fetchWithTimeout(url, 9e3);
    if (!resp.ok) {
      throw new Error(`Free translation endpoint returned status ${resp.status}`);
    }
    const payload = await resp.json();
    const segments = Array.isArray(payload?.[0]) ? payload[0] : [];
    const translatedChunk = segments.map((seg) => Array.isArray(seg) && typeof seg[0] === "string" ? seg[0] : "").join("").trim();
    if (!translatedChunk) {
      throw new Error("Empty translation segment returned from free provider.");
    }
    if (typeof payload?.[2] === "string" && payload[2].trim()) {
      detected = payload[2].trim().split("-")[0];
    }
    outParts.push(translatedChunk);
  }
  return {
    translatedText: outParts.join(" ").replace(/\s+/g, " ").trim(),
    detectedSource: detected
  };
}
async function translateSingleTextMyMemory(params) {
  const detectedLocal = !params.sourceLanguage || params.sourceLanguage === "auto" ? detectScriptLanguage(params.text).languageCode : params.sourceLanguage;
  const sl = toProviderLangCode(detectedLocal);
  const tl = toProviderLangCode(params.targetLanguage);
  const chunks = chunkTextForFreeTranslate(params.text, 460);
  if (chunks.length === 0) {
    return { translatedText: "", detectedSource: sl };
  }
  const outParts = [];
  for (const chunk of chunks) {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${encodeURIComponent(`${sl}|${tl}`)}`;
    const resp = await fetchWithTimeout(url, 9e3);
    if (!resp.ok) {
      throw new Error(`MyMemory returned status ${resp.status}`);
    }
    const data = await resp.json();
    const translated = data?.responseData?.translatedText?.trim();
    if (!translated || data.responseStatus && data.responseStatus >= 400) {
      throw new Error("MyMemory translation unavailable for this language pair.");
    }
    outParts.push(translated);
  }
  return {
    translatedText: outParts.join(" ").replace(/\s+/g, " ").trim(),
    detectedSource: sl.split("-")[0]
  };
}
async function translateBlocksFree(params) {
  const { blocks, sourceLanguage = "auto", targetLanguage } = params;
  const results = new Array(blocks.length);
  let detectedSourceLanguage = sourceLanguage === "auto" ? "en" : getLanguageMeta(sourceLanguage).code;
  let usedProvider = "free_gtx";
  let nextIdx = 0;
  const workerCount = Math.min(3, Math.max(1, blocks.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIdx < blocks.length) {
      const idx = nextIdx++;
      const block = blocks[idx];
      const clean = (block.text || "").trim();
      if (!clean) {
        results[idx] = { id: block.id, translatedText: "" };
        continue;
      }
      if (sourceLanguage !== "auto" && getLanguageMeta(sourceLanguage).code === getLanguageMeta(targetLanguage).code) {
        results[idx] = { id: block.id, translatedText: clean };
        continue;
      }
      try {
        const gtx = await translateSingleTextFreeGtx({
          text: clean,
          sourceLanguage,
          targetLanguage
        });
        results[idx] = { id: block.id, translatedText: gtx.translatedText };
        if (gtx.detectedSource) detectedSourceLanguage = gtx.detectedSource;
      } catch {
        const mm = await translateSingleTextMyMemory({
          text: clean,
          sourceLanguage,
          targetLanguage
        });
        usedProvider = "mymemory";
        results[idx] = { id: block.id, translatedText: mm.translatedText };
        if (mm.detectedSource) detectedSourceLanguage = mm.detectedSource;
      }
    }
  });
  await Promise.all(workers);
  return {
    items: results,
    detectedSourceLanguage,
    provider: usedProvider
  };
}

// src/integrations/supabase/config.ts
var LEGACY_DISCONNECTED_PROJECT_REF = "plmhjuqedtkiffzhberf";
var DEFAULT_SUPABASE_URL = "https://gkmyhgebjqkdvjzgbrhr.supabase.co";
var DEFAULT_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_rgJcImQqgXg8NJMKRqvFyg_y7g1jXfE";
var DEFAULT_SUPABASE_JWKS_URL = `${DEFAULT_SUPABASE_URL}/auth/v1/.well-known/jwks.json`;
function normalizeSupabaseUrl(rawUrl) {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) return "";
  const withoutApiSuffix = trimmed.replace(/\/+(?:rest|auth|storage|realtime)\/v1\/?$/i, "").replace(/\/+$/, "");
  if (withoutApiSuffix.toLowerCase().includes(LEGACY_DISCONNECTED_PROJECT_REF)) {
    return "";
  }
  return withoutApiSuffix;
}
function resolveSupabaseConfig(env) {
  const normalizedEnvUrl = normalizeSupabaseUrl(env?.url);
  const url = normalizedEnvUrl || DEFAULT_SUPABASE_URL;
  const envKey = (env?.key || "").trim();
  const isLegacyEnv = Boolean((env?.url || "").toLowerCase().includes(LEGACY_DISCONNECTED_PROJECT_REF));
  const publishableKey = !isLegacyEnv && envKey ? envKey : DEFAULT_SUPABASE_PUBLISHABLE_KEY;
  const refMatch = /^https?:\/\/([a-z0-9-]+)\.supabase\.co/i.exec(url);
  const projectRef = refMatch?.[1] || "";
  const rawJwks = (env?.jwksUrl || "").trim();
  const jwksUrl = rawJwks && !rawJwks.toLowerCase().includes(LEGACY_DISCONNECTED_PROJECT_REF) ? rawJwks : `${url}/auth/v1/.well-known/jwks.json`;
  return { url, publishableKey, projectRef, jwksUrl };
}

// src/lib/ai/jwtVerify.ts
import crypto from "node:crypto";
function decodeBase64UrlJson(segment) {
  try {
    const json = Buffer.from(segment, "base64url").toString("utf8");
    return JSON.parse(json);
  } catch {
    return null;
  }
}
function verifyJwtWithJwks(token, jwks, nowSeconds = Math.floor(Date.now() / 1e3)) {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { valid: false, reason: "malformed_jwt" };
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const claims = decodeBase64UrlJson(payloadB64);
  if (!header || !claims) {
    return { valid: false, reason: "invalid_json" };
  }
  if (typeof claims.exp === "number" && claims.exp <= nowSeconds) {
    return { valid: false, reason: "token_expired" };
  }
  const alg = header.alg || "";
  if (alg !== "ES256" && alg !== "RS256") {
    return { valid: false, reason: "unsupported_alg" };
  }
  const candidates = header.kid ? jwks.filter((k) => k.kid === header.kid) : jwks;
  if (candidates.length === 0) {
    return { valid: false, reason: "matching_jwk_not_found" };
  }
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
  const signature = Buffer.from(sigB64, "base64url");
  for (const jwk of candidates) {
    try {
      const publicKey = crypto.createPublicKey({
        key: jwk,
        format: "jwk"
      });
      const verified = alg === "ES256" ? crypto.verify(
        "sha256",
        signingInput,
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        signature
      ) : crypto.verify("RSA-SHA256", signingInput, publicKey, signature);
      if (verified) {
        return { valid: true, claims };
      }
    } catch {
    }
  }
  return { valid: false, reason: "invalid_signature" };
}

// src/lib/ai/apiBase.ts
import { Capacitor } from "@capacitor/core";
var DEFAULT_ALLOWED_ORIGINS = /* @__PURE__ */ new Set([
  "https://localhost",
  "http://localhost",
  "capacitor://localhost",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173"
]);
function parseHttpOrigin(raw) {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed === "MY_APP_URL") return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "capacitor:") {
      return parsed.host ? `capacitor://${parsed.host}` : null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin && parsed.origin !== "null" ? parsed.origin : null;
  } catch {
    return null;
  }
}
function getAllowedCorsOrigins(appUrlEnv, extraOriginsCsv) {
  const allowed = new Set(DEFAULT_ALLOWED_ORIGINS);
  const appOrigin = parseHttpOrigin(appUrlEnv);
  if (appOrigin) {
    allowed.add(appOrigin);
  }
  if (extraOriginsCsv) {
    for (const part of extraOriginsCsv.split(",")) {
      const origin = parseHttpOrigin(part);
      if (origin) {
        allowed.add(origin);
      }
    }
  }
  return allowed;
}
function resolveCorsOrigin(requestOrigin, appUrlEnv, extraOriginsCsv) {
  const origin = parseHttpOrigin(requestOrigin);
  if (!origin) return null;
  const allowed = getAllowedCorsOrigins(appUrlEnv, extraOriginsCsv);
  return allowed.has(origin) ? origin : null;
}

// src/lib/promotions/statusViewsApi.ts
import crypto3 from "crypto";

// src/lib/promotions/deviceIdentity.ts
import crypto2 from "crypto";
var ANON_DEVICE_COOKIE_NAME = "sv_anon_device";
var ANON_DEVICE_HEADER_NAME = "x-sv-device-token";
var NIL_UUID = "00000000-0000-0000-0000-000000000000";
var UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isValidUuid(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed === NIL_UUID) return false;
  return UUID_REGEX.test(trimmed);
}
function signDeviceUuid(deviceUuid, secret) {
  const normalized = deviceUuid.trim().toLowerCase();
  if (!isValidUuid(normalized)) {
    throw new Error("Cannot sign invalid device UUID");
  }
  const sig = crypto2.createHmac("sha256", secret).update(normalized, "utf8").digest("base64url");
  return `${normalized}.${sig}`;
}
function verifySignedDeviceToken(rawToken, secret) {
  if (typeof rawToken !== "string") return { valid: false };
  const trimmed = rawToken.trim();
  const dotIdx = trimmed.indexOf(".");
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) {
    return { valid: false };
  }
  const candidateUuid = trimmed.slice(0, dotIdx).toLowerCase();
  const providedSig = trimmed.slice(dotIdx + 1);
  if (!isValidUuid(candidateUuid)) {
    return { valid: false };
  }
  const expectedSig = crypto2.createHmac("sha256", secret).update(candidateUuid, "utf8").digest("base64url");
  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    return { valid: false };
  }
  if (!crypto2.timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false };
  }
  return { valid: true, deviceUuid: candidateUuid };
}
function parseCookieHeader(cookieHeader) {
  const result = {};
  if (!cookieHeader || typeof cookieHeader !== "string") return result;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}
function buildAnonDeviceSetCookie(signedToken, options) {
  const encoded = encodeURIComponent(signedToken);
  const isSecure = options?.isSecure !== false;
  if (isSecure) {
    return `${ANON_DEVICE_COOKIE_NAME}=${encoded}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=None; Partitioned`;
  }
  return `${ANON_DEVICE_COOKIE_NAME}=${encoded}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`;
}
function buildClearAnonDeviceCookie(options) {
  const isSecure = options?.isSecure !== false;
  if (isSecure) {
    return `${ANON_DEVICE_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`;
  }
  return `${ANON_DEVICE_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
}
function isTrustedMutationRequest(params) {
  const {
    originHeader,
    hostHeader,
    forwardedHostHeader,
    requestedWithHeader,
    allowedOrigins
  } = params;
  if ((requestedWithHeader || "").toLowerCase() === "xmlhttprequest") {
    if (!originHeader) return true;
  }
  if (!originHeader) {
    return (requestedWithHeader || "").toLowerCase() === "xmlhttprequest";
  }
  try {
    const parsed = new URL(originHeader);
    const requestHost = (forwardedHostHeader || hostHeader || "").split(",")[0].trim().toLowerCase();
    if (requestHost && parsed.host.toLowerCase() === requestHost) {
      return true;
    }
    if (allowedOrigins?.has(parsed.origin)) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

// src/lib/promotions/statusViewsApi.ts
function isSecureRequest(req) {
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").toLowerCase();
  if (forwardedProto) {
    return forwardedProto.split(",")[0].trim() === "https";
  }
  const origin = String(req.headers.origin || "").toLowerCase();
  if (origin.startsWith("https://") || origin.startsWith("capacitor://")) {
    return true;
  }
  if (origin.startsWith("http://")) {
    return false;
  }
  return Boolean(req.secure);
}
function resolveAnonymousDevice(req, res, secret, mintIfMissing) {
  const isSecure = isSecureRequest(req);
  const cookies = parseCookieHeader(req.headers.cookie);
  const rawCookie = typeof cookies[ANON_DEVICE_COOKIE_NAME] === "string" ? cookies[ANON_DEVICE_COOKIE_NAME].trim() : "";
  const rawHeaderVal = req.headers[ANON_DEVICE_HEADER_NAME];
  const rawHeader = typeof rawHeaderVal === "string" ? rawHeaderVal.trim() : "";
  if (rawCookie) {
    const verifiedCookie = verifySignedDeviceToken(rawCookie, secret);
    if (verifiedCookie.valid && verifiedCookie.deviceUuid) {
      res.setHeader("X-SV-Device-Token", rawCookie);
      return { ok: true, deviceUuid: verifiedCookie.deviceUuid, signedToken: rawCookie };
    }
    res.append("Set-Cookie", buildClearAnonDeviceCookie({ isSecure }));
    return { ok: false, error: "Invalid anonymous device identifier" };
  }
  if (rawHeader) {
    const verifiedHeader = verifySignedDeviceToken(rawHeader, secret);
    if (!verifiedHeader.valid || !verifiedHeader.deviceUuid) {
      return { ok: false, error: "Invalid anonymous device identifier" };
    }
    res.append("Set-Cookie", buildAnonDeviceSetCookie(rawHeader, { isSecure }));
    res.setHeader("X-SV-Device-Token", rawHeader);
    return { ok: true, deviceUuid: verifiedHeader.deviceUuid, signedToken: rawHeader };
  }
  if (!mintIfMissing) {
    return { ok: true, deviceUuid: null };
  }
  const freshUuid = crypto3.randomUUID();
  const signedToken = signDeviceUuid(freshUuid, secret);
  res.append("Set-Cookie", buildAnonDeviceSetCookie(signedToken, { isSecure }));
  res.setHeader("X-SV-Device-Token", signedToken);
  return { ok: true, deviceUuid: freshUuid, signedToken, newlyMinted: true };
}
function registerStatusViewRoutes(app, deps) {
  const verifyCsrf = (req) => isTrustedMutationRequest({
    originHeader: typeof req.headers.origin === "string" ? req.headers.origin : null,
    hostHeader: typeof req.headers.host === "string" ? req.headers.host : null,
    forwardedHostHeader: typeof req.headers["x-forwarded-host"] === "string" ? req.headers["x-forwarded-host"] : null,
    requestedWithHeader: typeof req.headers["x-requested-with"] === "string" ? req.headers["x-requested-with"] : null,
    allowedOrigins: deps.getAllowedOrigins()
  });
  app.get("/api/statuses/viewed", async (req, res) => {
    try {
      const auth = await deps.verifyStrictAuth(req);
      if (auth.error) {
        return res.status(401).json({ success: false, error: auth.error });
      }
      const device = resolveAnonymousDevice(req, res, deps.deviceSigningSecret, !auth.authenticated);
      if (!device.ok) {
        return res.status(400).json({ success: false, error: device.error });
      }
      const rateKey = auth.authenticated ? `status-read:u:${auth.userId}` : `status-read:d:${device.deviceUuid || req.ip || "anon"}`;
      if (!deps.checkRateLimit(rateKey, 120)) {
        return res.status(429).json({ success: false, error: "Too many requests" });
      }
      const viewedIds = await deps.executor.getViewedStatusIds({
        userId: auth.userId ?? null,
        userToken: auth.token ?? null,
        anonymousDeviceId: device.deviceUuid
      });
      return res.json({
        success: true,
        identityType: auth.authenticated ? "authenticated" : "anonymous",
        viewedIds,
        deviceToken: !auth.authenticated ? device.signedToken ?? null : null
      });
    } catch (err) {
      console.error("[StatusViews] GET /api/statuses/viewed failed:", err instanceof Error ? err.message : err);
      return res.status(500).json({ success: false, error: "Failed to load status views" });
    }
  });
  app.post("/api/statuses/reconcile-device", async (req, res) => {
    if (!verifyCsrf(req)) {
      return res.status(403).json({ success: false, error: "Forbidden request origin" });
    }
    try {
      const auth = await deps.verifyStrictAuth(req);
      if (!auth.authenticated || !auth.userId || !auth.token) {
        return res.status(401).json({ success: false, error: auth.error || "Authentication required" });
      }
      if (!deps.checkRateLimit(`status-reconcile:${auth.userId}`, 30)) {
        return res.status(429).json({ success: false, error: "Too many reconciliation requests" });
      }
      const device = resolveAnonymousDevice(req, res, deps.deviceSigningSecret, false);
      if (!device.ok) {
        return res.status(400).json({ success: false, error: device.error });
      }
      if (!device.deviceUuid) {
        return res.json({ success: true, reconciledCount: 0 });
      }
      const reconciledCount = await deps.executor.reconcileAnonymousViews({
        userId: auth.userId,
        userToken: auth.token,
        anonymousDeviceId: device.deviceUuid
      });
      console.info(
        JSON.stringify({
          event: "status_views_reconciled",
          userId: auth.userId,
          reconciledCount
        })
      );
      return res.json({ success: true, reconciledCount });
    } catch (err) {
      console.error("[StatusViews] Reconcile failed:", err instanceof Error ? err.message : err);
      return res.status(500).json({ success: false, error: "Failed to reconcile device views" });
    }
  });
  app.post("/api/statuses/:statusId/view", async (req, res) => {
    if (!verifyCsrf(req)) {
      return res.status(403).json({ success: false, error: "Forbidden request origin" });
    }
    const statusId = String(req.params.statusId || "").trim();
    if (!isValidUuid(statusId)) {
      return res.status(400).json({
        success: false,
        counted: false,
        status_id: statusId,
        error: "Invalid status ID format"
      });
    }
    try {
      const auth = await deps.verifyStrictAuth(req);
      if (auth.error) {
        return res.status(401).json({
          success: false,
          counted: false,
          status_id: statusId,
          error: auth.error
        });
      }
      const device = resolveAnonymousDevice(
        req,
        res,
        deps.deviceSigningSecret,
        !auth.authenticated
      );
      if (!device.ok) {
        return res.status(400).json({
          success: false,
          counted: false,
          status_id: statusId,
          error: device.error
        });
      }
      const rateKey = auth.authenticated ? `status-view:u:${auth.userId}` : `status-view:d:${device.deviceUuid || req.ip || "anon"}`;
      if (!deps.checkRateLimit(rateKey, 60)) {
        return res.status(429).json({
          success: false,
          counted: false,
          status_id: statusId,
          error: "Too many view requests. Please slow down."
        });
      }
      const result = await deps.executor.recordStatusView({
        statusId,
        userId: auth.userId ?? null,
        userToken: auth.token ?? null,
        anonymousDeviceId: device.deviceUuid
      });
      if (result.httpStatus === 200 && result.body.success) {
        console.info(
          JSON.stringify({
            event: "status_view_processed",
            status_id: statusId,
            identity_type: result.body.identity_type,
            counted: result.body.counted,
            total_views: result.body.total_views
          })
        );
      }
      return res.status(result.httpStatus).json({
        ...result.body,
        ...device.signedToken && !auth.authenticated ? { deviceToken: device.signedToken } : {}
      });
    } catch (err) {
      console.error("[StatusViews] POST /api/statuses/:statusId/view failed:", err instanceof Error ? err.message : err);
      return res.status(500).json({
        success: false,
        counted: false,
        status_id: statusId,
        error: "Failed to record status view"
      });
    }
  });
  app.get("/api/statuses/:statusId/views", async (req, res) => {
    const statusId = String(req.params.statusId || "").trim();
    if (!isValidUuid(statusId)) {
      return res.status(400).json({ success: false, error: "Invalid status ID format" });
    }
    const rateKey = `status-count:${req.ip || "local"}`;
    if (!deps.checkRateLimit(rateKey, 120)) {
      return res.status(429).json({ success: false, error: "Too many requests" });
    }
    try {
      const info = await deps.executor.getAuthoritativeStatusViews({ statusId });
      if (!info.found) {
        return res.status(404).json({ success: false, status_id: statusId, error: "Status not found" });
      }
      return res.json({
        success: true,
        status_id: statusId,
        total_views: info.total_views
      });
    } catch (err) {
      console.error("[StatusViews] GET /api/statuses/:statusId/views failed:", err instanceof Error ? err.message : err);
      return res.status(500).json({ success: false, error: "Failed to fetch status views" });
    }
  });
}

// src/lib/pdf-engine/pdfValidator.ts
import crypto4 from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
var MAX_PDF_BYTES = 150 * 1024 * 1024;
var DEFAULT_MAX_PDF_PAGES = (() => {
  const raw = Number(process.env.PDF_MAX_PAGES || 1500);
  return Number.isFinite(raw) ? Math.max(1, Math.min(5e3, Math.floor(raw))) : 1500;
})();
var PdfValidationError = class extends Error {
  status;
  code;
  constructor(message, status = 400, code = "PDF_INVALID") {
    super(message);
    this.name = "PdfValidationError";
    this.status = status;
    this.code = code;
  }
};
function assertSafePdfPageCount(totalPages, maxPages = DEFAULT_MAX_PDF_PAGES) {
  const limit = Math.max(1, Math.min(5e3, Math.floor(maxPages || DEFAULT_MAX_PDF_PAGES)));
  if (totalPages > limit) {
    throw new PdfValidationError(
      `PDF exceeds maximum allowed page limit (${totalPages} pages > ${limit} max).`,
      422,
      "PDF_TOO_MANY_PAGES"
    );
  }
}
function assertNotCancelled(signal) {
  if (signal?.aborted) {
    throw new PdfValidationError("PDF processing job was cancelled.", 499, "JOB_CANCELLED");
  }
}
function hasPdfMagicSignature(bytes) {
  if (!bytes || bytes.length < 5) return false;
  const scanLimit = Math.min(bytes.length - 5, 1024);
  for (let i = 0; i <= scanLimit; i++) {
    if (bytes[i] === 37 && // %
    bytes[i + 1] === 80 && // P
    bytes[i + 2] === 68 && // D
    bytes[i + 3] === 70 && // F
    bytes[i + 4] === 45) {
      return true;
    }
  }
  return false;
}
function detectPdfEncryptionMarker(bytes) {
  const tailSlice = bytes.subarray(Math.max(0, bytes.length - 64 * 1024));
  const tailStr = Buffer.from(tailSlice).toString("latin1");
  return /\/Encrypt\b/.test(tailStr);
}
function assertValidPdfBuffer(bytes, mimeType) {
  if (!bytes || bytes.byteLength === 0) {
    throw new PdfValidationError("PDF payload is empty.", 400, "PDF_EMPTY");
  }
  if (bytes.byteLength > MAX_PDF_BYTES) {
    throw new PdfValidationError(
      `PDF exceeds maximum allowed size of ${Math.round(MAX_PDF_BYTES / (1024 * 1024))} MB.`,
      413,
      "PDF_TOO_LARGE"
    );
  }
  if (mimeType && !/pdf|octet-stream/i.test(mimeType)) {
    throw new PdfValidationError(
      `Unsupported MIME type "${mimeType}". Expected application/pdf.`,
      415,
      "UNSUPPORTED_MIME"
    );
  }
  if (!hasPdfMagicSignature(bytes)) {
    throw new PdfValidationError(
      "File does not contain a valid %PDF- file header.",
      400,
      "INVALID_PDF_HEADER"
    );
  }
}
function sha256Hex(input) {
  return crypto4.createHash("sha256").update(input).digest("hex");
}
function isPrivateOrBlockedIpv4(ip) {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}
function isPrivateOrBlockedIp(host) {
  const clean = host.replace(/^\[|\]$/g, "").toLowerCase();
  const ipVer = net.isIP(clean);
  if (ipVer === 4) return isPrivateOrBlockedIpv4(clean);
  if (ipVer === 6) {
    if (clean === "::1" || clean === "::") return true;
    if (clean.startsWith("::ffff:")) {
      const mappedV4 = clean.slice(7);
      if (net.isIP(mappedV4) === 4) return isPrivateOrBlockedIpv4(mappedV4);
    }
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true;
    if (clean.startsWith("fe80")) return true;
    return false;
  }
  return false;
}
function assertSafePdfSourceUrl(rawUrl, options) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new PdfValidationError("Invalid PDF source URL.", 400, "INVALID_URL");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new PdfValidationError("Only http/https PDF URLs are permitted.", 400, "UNSAFE_URL_SCHEME");
  }
  if (parsed.username || parsed.password) {
    throw new PdfValidationError("Credentials in PDF URL are not permitted.", 400, "UNSAFE_URL_AUTH");
  }
  const explicitLoopbackAllowed = options?.allowLoopbackOrigins?.includes(parsed.origin) ?? false;
  const host = parsed.hostname.toLowerCase();
  const blockedHosts = /* @__PURE__ */ new Set([
    "localhost",
    "metadata.google.internal",
    "metadata",
    "169.254.169.254"
  ]);
  if (!explicitLoopbackAllowed) {
    if (blockedHosts.has(host) || host.endsWith(".local") || host.endsWith(".internal")) {
      throw new PdfValidationError("Access to internal/local PDF hosts is blocked.", 403, "SSRF_BLOCKED");
    }
    if (isPrivateOrBlockedIp(host)) {
      throw new PdfValidationError("Access to private network PDF addresses is blocked.", 403, "SSRF_BLOCKED");
    }
  }
  return parsed;
}
function resolveSafeCachePath(baseDir, ...segments) {
  const safeBase = path.resolve(baseDir);
  const cleaned = segments.map((s) => s.replace(/[^a-zA-Z0-9._-]/g, "_"));
  const resolved = path.resolve(safeBase, ...cleaned);
  if (resolved !== safeBase && !resolved.startsWith(safeBase + path.sep)) {
    throw new PdfValidationError("Invalid cache path traversal detected.", 400, "PATH_TRAVERSAL");
  }
  return resolved;
}
async function fetchValidatedPdfBytes(sourceUrl, options) {
  const timeoutMs = options?.timeoutMs ?? 45e3;
  const maxRedirects = options?.maxRedirects ?? 4;
  let currentUrl = assertSafePdfSourceUrl(sourceUrl, options).toString();
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let resp;
    try {
      resp = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: "application/pdf,application/octet-stream,*/*;q=0.8",
          "User-Agent": "SHA-VERSE-Bookshelf-PDFEngine/1.0"
        }
      });
    } finally {
      clearTimeout(timer);
    }
    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get("location");
      if (!loc) {
        throw new PdfValidationError("Redirect missing location header.", 400, "REDIRECT_INVALID");
      }
      const nextUrl = new URL(loc, currentUrl).toString();
      currentUrl = assertSafePdfSourceUrl(nextUrl, options).toString();
      continue;
    }
    if (!resp.ok) {
      throw new PdfValidationError(
        `Unable to download PDF source (HTTP ${resp.status}).`,
        resp.status === 404 ? 404 : 502,
        "PDF_FETCH_FAILED"
      );
    }
    const contentLengthHeader = resp.headers.get("content-length");
    if (contentLengthHeader) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > MAX_PDF_BYTES) {
        throw new PdfValidationError("Remote PDF exceeds maximum allowed file size.", 413, "PDF_TOO_LARGE");
      }
    }
    const contentType = resp.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (contentType && /text\/html|application\/json|text\/xml/.test(contentType)) {
      throw new PdfValidationError(
        `Remote URL returned "${contentType}" instead of a PDF document.`,
        415,
        "UNSUPPORTED_MIME"
      );
    }
    const arrBuf = await resp.arrayBuffer();
    const bytes = new Uint8Array(arrBuf);
    assertValidPdfBuffer(bytes, contentType);
    return {
      bytes,
      sourceHash: sha256Hex(bytes),
      finalUrl: currentUrl
    };
  }
  throw new PdfValidationError("Too many redirects while fetching PDF.", 400, "TOO_MANY_REDIRECTS");
}
function sanitizeLocalTempDir(baseDir) {
  const safeBase = path.resolve(baseDir);
  if (fs.existsSync(safeBase)) {
    const stat = fs.lstatSync(safeBase);
    if (stat.isSymbolicLink()) {
      throw new PdfValidationError("Cache directory must not be a symlink.", 500, "UNSAFE_CACHE_DIR");
    }
  } else {
    fs.mkdirSync(safeBase, { recursive: true, mode: 448 });
  }
}

// src/lib/pdf-engine/authService.ts
var UUID_REGEX2 = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isUuid(value) {
  return UUID_REGEX2.test(value.trim());
}
function createSupabaseBookAuthorizer(config) {
  const baseUrl = (config.supabaseUrl || "").replace(/\/+$/, "");
  const anonKey = config.supabaseAnonKey || "";
  const secretKey = config.supabaseSecretKey || "";
  const configured = Boolean(baseUrl && (secretKey || anonKey));
  return {
    async getBookAccess(bookId, userToken) {
      const cleanBookId = bookId.trim();
      if (!configured || !isUuid(cleanBookId)) {
        return {
          bookId: cleanBookId,
          exists: false,
          visibility: "public",
          ownerUserId: null,
          channelId: null,
          bookUrl: null,
          verifiedByStore: false
        };
      }
      const apiKey = secretKey || anonKey;
      const bearer = secretKey || userToken || anonKey;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const resp = await fetch(
          `${baseUrl}/rest/v1/books?id=eq.${encodeURIComponent(cleanBookId)}&select=id,visibility,book_url,channel_id,channels(user_id)&limit=1`,
          {
            headers: {
              apikey: apiKey,
              Authorization: `Bearer ${bearer}`,
              Accept: "application/json"
            },
            signal: controller.signal
          }
        );
        if (!resp.ok) {
          return {
            bookId: cleanBookId,
            exists: false,
            visibility: "private",
            ownerUserId: null,
            channelId: null,
            bookUrl: null,
            verifiedByStore: resp.status === 401 || resp.status === 403
          };
        }
        const rows = await resp.json();
        if (!Array.isArray(rows) || rows.length === 0) {
          return {
            bookId: cleanBookId,
            exists: false,
            visibility: "private",
            ownerUserId: null,
            channelId: null,
            bookUrl: null,
            verifiedByStore: Boolean(secretKey)
          };
        }
        const row = rows[0];
        const ch = Array.isArray(row.channels) ? row.channels[0] : row.channels;
        const visRaw = String(row.visibility || "public").toLowerCase();
        const visibility = visRaw === "private" ? "private" : visRaw === "unlisted" ? "unlisted" : "public";
        return {
          bookId: row.id,
          exists: true,
          visibility,
          ownerUserId: ch?.user_id ?? null,
          channelId: row.channel_id ?? null,
          bookUrl: row.book_url ?? null,
          verifiedByStore: true
        };
      } catch {
        return {
          bookId: cleanBookId,
          exists: false,
          visibility: "public",
          ownerUserId: null,
          channelId: null,
          bookUrl: null,
          verifiedByStore: false
        };
      } finally {
        clearTimeout(timer);
      }
    }
  };
}
function assertBookMutationAuthorized(params) {
  const { access, callerUserId } = params;
  if (!callerUserId) {
    throw new PdfValidationError("Authentication required.", 401, "UNAUTHORIZED");
  }
  if (access.verifiedByStore && !access.exists) {
    throw new PdfValidationError("Book not found or you do not have access to modify it.", 404, "BOOK_NOT_FOUND");
  }
  if (access.ownerUserId && access.ownerUserId !== callerUserId) {
    throw new PdfValidationError(
      "Forbidden: only the book owner can trigger or modify PDF processing.",
      403,
      "FORBIDDEN_NOT_OWNER"
    );
  }
}
function assertBookReadAuthorized(params) {
  const { access, callerUserId } = params;
  if (access.visibility === "private") {
    if (!callerUserId) {
      throw new PdfValidationError(
        "Authentication required to access this private book.",
        401,
        "UNAUTHORIZED"
      );
    }
    if (access.verifiedByStore && !access.exists) {
      throw new PdfValidationError("Forbidden: you do not have access to this book.", 403, "FORBIDDEN");
    }
    if (access.ownerUserId && access.ownerUserId !== callerUserId) {
      throw new PdfValidationError("Forbidden: private book access denied.", 403, "FORBIDDEN");
    }
  }
}

// src/lib/pdf-engine/jobManager.ts
import crypto7 from "node:crypto";
import { EventEmitter } from "node:events";
import fs4 from "node:fs";

// src/lib/pdf-engine/schema.ts
import { z } from "zod";

// src/lib/reader/types.ts
var SEMANTIC_SCHEMA_VERSION = 1;

// src/lib/pdf-engine/schema.ts
var InlineRunSchema = z.object({
  text: z.string(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional()
});
var BBoxSchema = z.tuple([z.number(), z.number(), z.number(), z.number()]);
var BaseBlockFields = {
  id: z.string().min(1),
  page: z.number().int().min(1),
  bbox: BBoxSchema.optional(),
  confidence: z.number().min(0).max(1).optional(),
  lowConfidence: z.boolean().optional(),
  ocrEngine: z.string().optional(),
  sourceType: z.enum(["digital", "ocr", "hybrid"]).optional()
};
var BlockSchema = z.discriminatedUnion("type", [
  z.object({
    ...BaseBlockFields,
    type: z.literal("heading"),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    text: z.string().min(1),
    dir: z.enum(["ltr", "rtl"]),
    runs: z.array(InlineRunSchema).optional()
  }),
  z.object({
    ...BaseBlockFields,
    type: z.literal("paragraph"),
    text: z.string().min(1),
    dir: z.enum(["ltr", "rtl"]),
    indent: z.boolean().optional(),
    quote: z.boolean().optional(),
    small: z.boolean().optional(),
    subtype: z.enum(["body", "blockquote", "footnote", "caption", "equation"]).optional(),
    runs: z.array(InlineRunSchema).optional()
  }),
  z.object({
    ...BaseBlockFields,
    type: z.literal("list"),
    ordered: z.boolean(),
    items: z.array(z.string().min(1)).min(1),
    dir: z.enum(["ltr", "rtl"])
  }),
  z.object({
    ...BaseBlockFields,
    type: z.literal("image"),
    imageUrl: z.string().optional(),
    width: z.number().positive(),
    height: z.number().positive(),
    alt: z.string(),
    caption: z.string().optional(),
    fullPage: z.boolean().optional()
  }),
  z.object({
    ...BaseBlockFields,
    type: z.literal("table"),
    rows: z.array(z.array(z.string())).min(1),
    caption: z.string().optional()
  }),
  z.object({
    ...BaseBlockFields,
    type: z.literal("pagebreak")
  })
]);
var ChapterIndexEntrySchema = z.object({
  chapterId: z.string().min(1),
  chapterOrder: z.number().int().min(0),
  title: z.string().min(1),
  level: z.number().int().min(0),
  startPage: z.number().int().min(1),
  endPage: z.number().int().min(1),
  blockIndex: z.number().int().min(0),
  blockCount: z.number().int().min(0)
});
var PageClassificationSchema = z.object({
  page: z.number().int().min(1),
  classification: z.enum(["digital", "scanned", "mixed", "unreadable"]),
  decision: z.enum(["digital_text", "ocr", "hybrid", "raster_fallback"]),
  columns: z.number().int().min(1).max(3),
  hasImages: z.boolean(),
  hasTables: z.boolean(),
  scriptProfile: z.string(),
  confidence: z.number().min(0).max(1)
});
var QualityReportSchema = z.object({
  digitalPages: z.number().int().min(0),
  ocrPages: z.number().int().min(0),
  rasterizedPages: z.number().int().min(0),
  removedHeadersCount: z.number().int().min(0),
  removedFootersCount: z.number().int().min(0),
  dehyphenatedWordsCount: z.number().int().min(0),
  avgConfidence: z.number().min(0).max(1),
  lowConfidencePages: z.array(z.number().int().min(1)),
  warnings: z.array(z.string()),
  processingDurationMs: z.number().min(0).optional(),
  pageClassifications: z.array(PageClassificationSchema).optional()
});
var SemanticDocumentManifestSchema = z.object({
  documentId: z.string().min(1),
  bookId: z.string().min(1),
  versionNumber: z.number().int().min(1),
  schemaVersion: z.number().int().min(1),
  status: z.enum(["pending", "processing", "completed", "partial", "failed", "superseded"]),
  primaryLanguage: z.string().min(1),
  direction: z.enum(["ltr", "rtl"]),
  totalPages: z.number().int().min(1),
  totalChapters: z.number().int().min(0),
  totalBlocks: z.number().int().min(0),
  qualityReport: QualityReportSchema,
  chapters: z.array(ChapterIndexEntrySchema).min(1),
  pageToBlockMap: z.record(z.string(), z.string())
});
function extractBlockSearchableText(block) {
  if (block.type === "heading" || block.type === "paragraph") {
    return block.text;
  }
  if (block.type === "list") {
    return block.items.join(" ");
  }
  if (block.type === "table") {
    return block.rows.map((r) => r.join(" ")).join(" ");
  }
  if (block.type === "image" && block.alt) {
    return block.alt;
  }
  return "";
}
function validateSemanticDocument(bundle) {
  const errors = [];
  const manifestRes = SemanticDocumentManifestSchema.safeParse(bundle.manifest);
  if (!manifestRes.success) {
    for (const issue of manifestRes.error.issues.slice(0, 8)) {
      errors.push(`manifest.${issue.path.join(".")}: ${issue.message}`);
    }
  }
  if (!Array.isArray(bundle.chapters) || bundle.chapters.length === 0) {
    errors.push("Document must contain at least one chapter.");
  }
  let totalChapterBlocks = 0;
  for (let i = 0; i < bundle.chapters.length; i++) {
    const ch = bundle.chapters[i];
    if (!ch.chapterId || !ch.title) {
      errors.push(`Chapter[${i}] missing chapterId or title.`);
    }
    totalChapterBlocks += ch.blocks.length;
    for (let j = 0; j < ch.blocks.length; j++) {
      const b = ch.blocks[j];
      const check = BlockSchema.safeParse(b);
      if (!check.success) {
        errors.push(`chapter[${i}].blocks[${j}]: ${check.error.issues[0]?.message ?? "invalid"}`);
        if (errors.length >= 12) break;
      }
    }
    if (errors.length >= 12) break;
  }
  if (totalChapterBlocks !== bundle.manifest.totalBlocks) {
    errors.push(
      `Manifest totalBlocks (${bundle.manifest.totalBlocks}) does not match chapter block sum (${totalChapterBlocks}).`
    );
  }
  if (bundle.manifest.schemaVersion < SEMANTIC_SCHEMA_VERSION) {
    errors.push(`Unsupported schemaVersion ${bundle.manifest.schemaVersion}`);
  }
  return {
    valid: errors.length === 0,
    errors
  };
}
function searchSemanticChapters(chapters, rawQuery, limit = 60) {
  const needle = rawQuery.trim().normalize("NFC");
  if (!needle) return [];
  const lowerNeedle = needle.toLocaleLowerCase();
  const hits = [];
  for (const ch of chapters) {
    for (const block of ch.blocks) {
      const text = extractBlockSearchableText(block).normalize("NFC");
      if (!text) continue;
      const lower = text.toLocaleLowerCase();
      let from = 0;
      while (from < lower.length) {
        const idx = lower.indexOf(lowerNeedle, from);
        if (idx < 0) break;
        const start = Math.max(0, idx - 48);
        const end = Math.min(text.length, idx + needle.length + 72);
        const prefix = start > 0 ? "\u2026" : "";
        const suffix = end < text.length ? "\u2026" : "";
        hits.push({
          chapterId: ch.chapterId,
          chapterTitle: ch.title,
          chapterIndex: ch.chapterOrder,
          page: block.page,
          blockId: block.id,
          snippet: `${prefix}${text.slice(start, end)}${suffix}`,
          matchIndex: idx
        });
        if (hits.length >= limit) return hits;
        from = idx + Math.max(1, needle.length);
      }
    }
  }
  return hits;
}
function buildChaptersFromBlocks(params) {
  const {
    documentId,
    versionNumber,
    blocks,
    rawChapters,
    totalPages,
    maxBlocksPerFallbackChapter = 140
  } = params;
  let anchors = rawChapters.length > 0 ? [...rawChapters] : [];
  if (anchors.length === 0) {
    if (blocks.length <= maxBlocksPerFallbackChapter) {
      anchors = [
        {
          id: "ch_1",
          title: "Document",
          blockIndex: 0,
          page: blocks[0]?.page || 1,
          level: 0
        }
      ];
    } else {
      for (let i = 0; i < blocks.length; i += maxBlocksPerFallbackChapter) {
        const b = blocks[i];
        anchors.push({
          id: `ch_${anchors.length + 1}`,
          title: `Section ${anchors.length + 1} (Page ${b?.page ?? 1})`,
          blockIndex: i,
          page: b?.page ?? 1,
          level: 0
        });
      }
    }
  }
  anchors.sort((a, b) => a.blockIndex - b.blockIndex);
  if (anchors[0].blockIndex > 0) {
    anchors.unshift({
      id: "ch_front",
      title: "Opening Pages",
      blockIndex: 0,
      page: blocks[0]?.page ?? 1,
      level: 0
    });
  }
  const chapters = [];
  const manifestChapters = [];
  for (let ci = 0; ci < anchors.length; ci++) {
    const cur = anchors[ci];
    const startIdx = Math.max(0, Math.min(cur.blockIndex, blocks.length));
    const next = anchors[ci + 1];
    const endIdx = next ? Math.max(startIdx, Math.min(next.blockIndex, blocks.length)) : blocks.length;
    const chBlocks = blocks.slice(startIdx, endIdx);
    const startPage = chBlocks[0]?.page ?? cur.page ?? 1;
    const endPage = chBlocks[chBlocks.length - 1]?.page ?? (next ? Math.max(startPage, next.page) : totalPages);
    const searchParts = [cur.title];
    let charCount = 0;
    for (const b of chBlocks) {
      const t = extractBlockSearchableText(b);
      if (t) {
        charCount += t.length;
        searchParts.push(t);
      }
    }
    const chapterId = cur.id || `ch_${ci + 1}`;
    const title = cur.title || `Chapter ${ci + 1}`;
    chapters.push({
      documentId,
      versionNumber,
      chapterId,
      chapterOrder: ci,
      title,
      level: cur.level,
      startPage,
      endPage,
      blocks: chBlocks,
      charCount,
      searchText: searchParts.join("\n")
    });
    manifestChapters.push({
      chapterId,
      chapterOrder: ci,
      title,
      level: cur.level,
      startPage,
      endPage,
      blockIndex: startIdx,
      blockCount: chBlocks.length
    });
  }
  return { chapters, manifestChapters };
}

// src/lib/pdf-engine/storageService.ts
var ORIGINAL_BOOKS_BUCKET = "books";
var PDF_ARTIFACTS_BUCKET = "pdf-artifacts";
function sanitizeStorageObjectPath(rawPath) {
  const clean = rawPath.trim().replace(/^\/+/, "").replace(/\\+/g, "/");
  if (!clean || clean.includes("..") || clean.includes("\0") || clean.length > 512) {
    throw new PdfValidationError("Invalid storage object path.", 400, "INVALID_STORAGE_PATH");
  }
  const parts = clean.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === "." || p === ".." || /[\r\n]/.test(p))) {
    throw new PdfValidationError("Invalid storage object path segment.", 400, "INVALID_STORAGE_PATH");
  }
  return parts.join("/");
}
function encodeStoragePath(objectPath) {
  return sanitizeStorageObjectPath(objectPath).split("/").map((seg) => encodeURIComponent(seg)).join("/");
}
var PdfStorageService = class {
  supabaseUrl;
  anonKey;
  secretKey;
  expectedHost;
  constructor(config) {
    this.supabaseUrl = (config?.supabaseUrl || "").replace(/\/+$/, "");
    this.anonKey = config?.supabaseAnonKey || "";
    this.secretKey = config?.supabaseSecretKey || "";
    try {
      this.expectedHost = this.supabaseUrl ? new URL(this.supabaseUrl).hostname.toLowerCase() : "";
    } catch {
      this.expectedHost = "";
    }
  }
  get isConfigured() {
    return Boolean(this.supabaseUrl && (this.secretKey || this.anonKey));
  }
  get hasServiceSigning() {
    return Boolean(this.supabaseUrl && this.secretKey);
  }
  headers(userToken, contentType) {
    const key = this.secretKey || this.anonKey;
    const bearer = this.secretKey || userToken || this.anonKey;
    const h = {
      apikey: key,
      Authorization: `Bearer ${bearer}`
    };
    if (contentType) {
      h["Content-Type"] = contentType;
    }
    return h;
  }
  /**
   * Parses a Supabase Storage URL belonging to our configured project host without duplicating files.
   */
  parseStorageObjectRef(sourceUrl) {
    if (!sourceUrl || !this.expectedHost) return null;
    try {
      const parsed = new URL(sourceUrl);
      if (parsed.hostname.toLowerCase() !== this.expectedHost) {
        return null;
      }
      const match = /^\/storage\/v1\/object\/(?:public|authenticated|sign)\/([^/]+)\/(.+)$/.exec(
        parsed.pathname
      );
      if (!match) return null;
      const bucket = decodeURIComponent(match[1]);
      const rawObjPath = decodeURIComponent(match[2]);
      return {
        bucket,
        objectPath: sanitizeStorageObjectPath(rawObjPath)
      };
    } catch {
      return null;
    }
  }
  buildArtifactPrefix(bookId, version) {
    return sanitizeStorageObjectPath(`${bookId}/v${version}`);
  }
  buildCheckpointPath(bookId, jobId) {
    return sanitizeStorageObjectPath(`${bookId}/tmp/checkpoint_${jobId}.json`);
  }
  async uploadJsonArtifact(objectPath, payload, userToken, bucket = PDF_ARTIFACTS_BUCKET) {
    if (!this.isConfigured) return null;
    const cleanPath = sanitizeStorageObjectPath(objectPath);
    const encoded = encodeStoragePath(cleanPath);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15e3);
    try {
      const resp = await fetch(`${this.supabaseUrl}/storage/v1/object/${bucket}/${encoded}`, {
        method: "POST",
        headers: {
          ...this.headers(userToken, "application/json"),
          "x-upsert": "true"
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      return resp.ok ? cleanPath : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  async uploadBinaryArtifact(objectPath, bytes, contentType, userToken, bucket = PDF_ARTIFACTS_BUCKET) {
    if (!this.isConfigured) return null;
    const cleanPath = sanitizeStorageObjectPath(objectPath);
    const encoded = encodeStoragePath(cleanPath);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2e4);
    try {
      const resp = await fetch(`${this.supabaseUrl}/storage/v1/object/${bucket}/${encoded}`, {
        method: "POST",
        headers: {
          ...this.headers(userToken, contentType),
          "x-upsert": "true"
        },
        body: Buffer.from(bytes),
        signal: controller.signal
      });
      return resp.ok ? cleanPath : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  async downloadJsonArtifact(objectPath, userToken, bucket = PDF_ARTIFACTS_BUCKET) {
    if (!this.isConfigured) return null;
    const encoded = encodeStoragePath(objectPath);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1e4);
    try {
      const resp = await fetch(`${this.supabaseUrl}/storage/v1/object/authenticated/${bucket}/${encoded}`, {
        headers: this.headers(userToken),
        signal: controller.signal
      });
      if (!resp.ok) return null;
      return await resp.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  async deleteArtifacts(objectPaths, userToken, bucket = PDF_ARTIFACTS_BUCKET) {
    if (!this.isConfigured || objectPaths.length === 0) return;
    const cleaned = objectPaths.map((p) => sanitizeStorageObjectPath(p));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8e3);
    try {
      await fetch(`${this.supabaseUrl}/storage/v1/object/${bucket}`, {
        method: "DELETE",
        headers: this.headers(userToken, "application/json"),
        body: JSON.stringify({ prefixes: cleaned }),
        signal: controller.signal
      });
    } catch {
    } finally {
      clearTimeout(timer);
    }
  }
  async createSignedUrl(params) {
    if (!this.isConfigured) return null;
    const expiresIn = Math.max(60, Math.min(3600, params.expiresInSeconds ?? 900));
    const encoded = encodeStoragePath(params.objectPath);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8e3);
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/storage/v1/object/sign/${encodeURIComponent(params.bucket)}/${encoded}`,
        {
          method: "POST",
          headers: this.headers(params.userToken, "application/json"),
          body: JSON.stringify({ expiresIn }),
          signal: controller.signal
        }
      );
      if (!resp.ok) return null;
      const body = await resp.json();
      const rel = body.signedURL || body.signedUrl;
      if (!rel) return null;
      if (rel.startsWith("http://") || rel.startsWith("https://")) {
        return rel;
      }
      return `${this.supabaseUrl}/storage/v1${rel.startsWith("/") ? "" : "/"}${rel}`;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
};

// src/lib/pdf-engine/workerPipeline.ts
import path4 from "node:path";
import { pathToFileURL } from "node:url";

// src/lib/reader/sanitize.ts
function stripControlChars(input) {
  let out = "";
  let changed = false;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code <= 8 || code === 11 || code === 12 || code >= 14 && code <= 31 || code === 127) {
      out += " ";
      changed = true;
    } else {
      out += input[i];
    }
  }
  return changed ? out : input;
}
var INVISIBLE = /[\uFEFF\u00AD\u2060]/g;
var PRIVATE_USE = /[\uE000-\uF8FF]/g;
var LIGATURES = {
  "\uFB00": "ff",
  "\uFB01": "fi",
  "\uFB02": "fl",
  "\uFB03": "ffi",
  "\uFB04": "ffl",
  "\uFB05": "st",
  "\uFB06": "st"
};
var MOJIBAKE = /[ÃÂÐÑà][\u0080-\u00BF]|â€|Ã¢â‚¬/;
function repairMojibake(input) {
  if (!MOJIBAKE.test(input)) return input;
  try {
    const bytes = new Uint8Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const code = input.charCodeAt(i);
      if (code > 255) return input;
      bytes[i] = code;
    }
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    if (decoded.includes("\uFFFD")) return input;
    return decoded;
  } catch {
    return input;
  }
}
function normalizeReaderText(input) {
  if (!input) return "";
  let text = repairMojibake(input);
  text = stripControlChars(text).replace(INVISIBLE, "").replace(PRIVATE_USE, "");
  text = text.replace(/[\uFB00-\uFB06]/g, (m) => LIGATURES[m] ?? m);
  try {
    text = text.normalize("NFC");
  } catch {
  }
  return text.replace(/[ \t\u00A0]{2,}/g, " ").trim();
}
function hasMathEquationSyntax(rawText) {
  const text = rawText.trim();
  if (!text) return false;
  if (/[≈≠≤≥∑∫∏√±×÷∂∇∞∈∉⊂⊆∪∩∀∃⇒⇔]/.test(text)) return true;
  const ocrNoiseCount = text.match(/[|\\;]/g)?.length ?? 0;
  if (ocrNoiseCount >= 2 || text.length > 160 || /[\u0900-\u097F\u0600-\u06FF]/.test(text)) return false;
  const hasMathFunc = /\b(?:sin|cos|tan|cot|sec|csc|log|ln|exp|lim|max|min|sqrt|det)\s*\(/i.test(text);
  if (hasMathFunc) return true;
  const hasEqualsWithMath = /(?:^|\s)[A-Za-z0-9()_^]+\s*=\s*[A-Za-z0-9()+\-*/^_.\s]+$/.test(text) && (/[+\-*/^_\d()]/.test(text) || /^[A-Za-z0-9]+\s*=\s*[A-Za-z0-9]+$/.test(text));
  const hasAlgebraic = /(?:[A-Za-z0-9)\]}]\s*[+\-*/^]\s*[A-Za-z0-9([{])/.test(text) && /[\d^_=]/.test(text);
  return hasEqualsWithMath || hasAlgebraic;
}
function repairSmallCaps(line) {
  const text = line.trim();
  if (!text || text.length > 140) return line;
  if (/[a-z]/.test(text)) return line;
  if (!/(?<!\b[B-HJ-Z]\s)\b[B-HJ-Z]\s+[A-Z]{2,}/.test(text)) return line;
  return text.replace(/(?<!\b[B-HJ-Z]\s)\b([B-HJ-Z])\s+([A-Z]{2,})/g, "$1$2");
}

// src/lib/reader/layoutEngine.ts
var RTL_RE = /[\u0590-\u05FF\u0600-\u06FF\u0700-\u074F\u0750-\u077F\u08A0-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
var CJK_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]/;
var COMBINING_NO_SPACE_RE = /^[\p{M}\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962\u0963\u064B-\u065F\u0670]/u;
var PUNCT_NO_LEAD_SPACE_RE = /^[,.;:!?)\]}%'"”’।॥۔؟]/;
var SENTENCE_END_RE = /[.!?"'”’)\]]\s*$|[۔।؟]\s*$/;
var BULLET_RE = /^\s*([•▪◦●○■□◆◇▸▹‣⁃·–—*]|\(?\d{1,3}[.)]|[a-zA-Z]\)|[ivxlcdm]+\)|[०-९]+[.)]|[٠-٩]+[.)])\s+/u;
var ORDERED_BULLET_RE = /^\s*(\(?\d{1,3}[.)]|[a-zA-Z]\)|[ivxlcdm]+\)|[०-९]+[.)]|[٠-٩]+[.)])\s+/u;
var CAPTION_RE = /^(?:Figure|Fig\.?|Table|Chart|Plate|Diagram|Illustration|चित्र|तालिका)\s+\d+(?:[.:]\s|\b)/i;
var FOOTNOTE_RE = /^(?:\[\d{1,3}\]|\(\d{1,3}\)|[*†‡§]\s|\d{1,2}\s+(?:See|Cf\.|Ibid|Op\.|Note|http|Source|देखें)|\d{1,2}\s+[A-Z][A-Za-z0-9\s,;:'"()./-]{14,}$)/;
var COMPOUND_PREFIX_RE = /^(?:well|self|all|high|low|long|short|full|half|non|pre|post|sub|anti|multi|semi|inter|over|under|cross|open|real|up|out|ex|vice|co|re|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|mother|father|brother|sister|step|right|left|up-to|state-of-the)$/i;
var COMPOUND_SUFFIX_RE = /^(?:known|made|built|respect|based|term|time|scale|level|rate|end|side|line|date|art|free|oriented|driven|friendly|ready|tested|world|wide|class|grade|looking|like|law|born|owned)$/i;
var isCjk = (s) => CJK_RE.test(s);
var countMatches = (s, re) => {
  let count = 0;
  for (const ch of s) {
    if (re.test(ch)) count++;
  }
  return count;
};
var isPredominantlyRtl = (s) => {
  const rtlCount = countMatches(s, RTL_RE);
  if (rtlCount === 0) return false;
  const ltrCount = countMatches(s, /[\u0900-\u097FA-Za-zÀ-ÿ]/);
  return rtlCount >= ltrCount;
};
var median = (values) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};
function shouldKeepHyphenOnJoin(prevText, nextChunk) {
  const leftMatch = /([\u0900-\u097FA-Za-zÀ-ÿ-]+)[-\u2010\u00AD]$/.exec(prevText.trim());
  const rightMatch = /^([\u0900-\u097FA-Za-zÀ-ÿ]+)/.exec(nextChunk.trim());
  if (!leftMatch || !rightMatch) return false;
  const leftWord = leftMatch[1];
  const rightWord = rightMatch[1];
  if (/\u00AD$/.test(prevText.trim())) return false;
  if (/[\u0900-\u097F]/.test(leftWord) && /[\u0900-\u097F]/.test(rightWord)) {
    return leftWord.length >= 2 && rightWord.length >= 2;
  }
  if (/^[A-Z]/.test(rightWord)) return true;
  if (leftWord.includes("-")) return true;
  if (COMPOUND_PREFIX_RE.test(leftWord) || COMPOUND_SUFFIX_RE.test(rightWord)) {
    return true;
  }
  return false;
}
function dedupeRawItems(items) {
  if (items.length <= 1) return items;
  const out = [];
  for (const item of items) {
    const trimmed = item.str.trim();
    if (!trimmed) {
      out.push(item);
      continue;
    }
    const tolY = Math.max(item.size * 0.22, 1.8);
    const tolX = Math.max(item.size * 0.25, 2.2);
    let duplicateOf = null;
    for (let i = out.length - 1; i >= 0; i--) {
      const existing = out[i];
      if (Math.abs(existing.y - item.y) > tolY) {
        if (out.length - i > 60) break;
        continue;
      }
      if (existing.str.trim() === trimmed && Math.abs(existing.x - item.x) <= tolX && Math.abs(existing.size - item.size) <= Math.max(2, existing.size * 0.25)) {
        duplicateOf = existing;
        break;
      }
    }
    if (duplicateOf) {
      if (Math.abs(duplicateOf.x - item.x) > 0.05) {
        duplicateOf.bold = true;
      }
      continue;
    }
    out.push({ ...item });
  }
  return out;
}
function orderRtlLineItems(bucket) {
  const rtlSorted = [...bucket].sort((a, b) => b.x - a.x);
  const out = [];
  let ltrRun = [];
  const isPureLtrToken = (s) => {
    const t = s.trim();
    return t.length > 0 && /[A-Za-zÀ-ÿ]/.test(t) && !RTL_RE.test(t);
  };
  const flushLtr = () => {
    if (!ltrRun.length) return;
    ltrRun.sort((a, b) => a.x - b.x);
    out.push(...ltrRun);
    ltrRun = [];
  };
  for (const item of rtlSorted) {
    if (isPureLtrToken(item.str)) {
      ltrRun.push(item);
    } else {
      flushLtr();
      out.push(item);
    }
  }
  flushLtr();
  return out;
}
function mergeInlineRuns(runs) {
  const merged = [];
  for (const r of runs) {
    if (!r.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && Boolean(prev.bold) === Boolean(r.bold) && Boolean(prev.italic) === Boolean(r.italic)) {
      prev.text += r.text;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}
function buildLines(items) {
  const mapped = items.filter((it) => typeof it.str === "string" && it.str.length > 0).map((it) => {
    const t = it.transform || [10, 0, 0, 10, 0, 0];
    const size = Math.hypot(t[0], t[1]) || Math.hypot(t[2], t[3]) || 10;
    const font = String(it.fontName || "");
    return {
      str: it.str,
      x: Number(t[4]) || 0,
      y: Number(t[5]) || 0,
      width: Math.max(0, Number(it.width) || 0),
      size,
      bold: /bold|black|heavy|semibold|demi/i.test(font),
      italic: /italic|oblique|slanted/i.test(font)
    };
  });
  if (!mapped.length) return [];
  const raw = dedupeRawItems(mapped);
  const buckets = [];
  const sorted = [...raw].sort((a, b) => b.y - a.y);
  let current = [];
  let currentY = sorted[0].y;
  for (const item of sorted) {
    const tolerance = Math.max(item.size * 0.48, 2);
    if (Math.abs(item.y - currentY) <= tolerance) {
      current.push(item);
    } else {
      if (current.length) buckets.push(current);
      current = [item];
      currentY = item.y;
    }
  }
  if (current.length) buckets.push(current);
  return buckets.map((bucket) => {
    const combinedRaw = bucket.map((b) => b.str).join("");
    const rtlLine = isPredominantlyRtl(combinedRaw);
    const ltrSorted = [...bucket].sort((a, b) => a.x - b.x);
    const ordered = rtlLine ? orderRtlLineItems(bucket) : ltrSorted;
    let text = "";
    const runs = [];
    const cells = [];
    const nonWsXs = [];
    let curCellText = "";
    let curCellX = ordered[0]?.x ?? 0;
    let curCellRight = ordered[0] ? ordered[0].x + ordered[0].width : 0;
    let prev = null;
    let sawExplicitSpace = false;
    for (const item of ordered) {
      const s = item.str;
      if (s.trim().length === 0) {
        if (text && !/\s$/.test(text)) {
          sawExplicitSpace = true;
        }
        continue;
      }
      if (!rtlLine && prev && s.trim().length > 1 && prev.str.trim() === s.trim() && item.x < prev.x + prev.width * 0.4) {
        continue;
      }
      let prependSpace = false;
      let startsNewCell = false;
      if (prev && text) {
        const isSmallCapGlue = !rtlLine && /^[A-Z]$/.test(prev.str.trim()) && /^[A-Z]{2,}/.test(s.trim()) && prev.size > item.size * 1.12;
        const gapRight = item.x - (prev.x + prev.width);
        const gapLeft = prev.x - (item.x + item.width);
        const horizontalGap = rtlLine ? item.x > prev.x + prev.width * 0.5 ? gapRight : gapLeft : gapRight;
        const prevEndsWithHalant = /[\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0C4D\u0D4D\u200D]$/.test(prev.str);
        const noSpaceBefore = COMBINING_NO_SPACE_RE.test(s) || PUNCT_NO_LEAD_SPACE_RE.test(s) || prevEndsWithHalant || isCjk(s) || isSmallCapGlue;
        const refSize = Math.max(prev.size, item.size);
        if (!noSpaceBefore && horizontalGap > Math.max(refSize * 1.85, 22)) {
          startsNewCell = true;
        }
        if (!noSpaceBefore && (sawExplicitSpace || horizontalGap > refSize * 0.24) && !/\s$/.test(text) && !/^\s/.test(s)) {
          prependSpace = true;
        } else if (isSmallCapGlue && /\s$/.test(text)) {
          text = text.replace(/\s+$/, "");
          curCellText = curCellText.replace(/\s+$/, "");
        }
      }
      sawExplicitSpace = false;
      if (startsNewCell) {
        const cleanedCell = repairSmallCaps(normalizeReaderText(curCellText));
        if (cleanedCell) {
          cells.push({ text: cleanedCell, x: curCellX, right: curCellRight });
        }
        curCellText = s;
        curCellX = item.x;
        curCellRight = item.x + item.width;
      } else {
        if (prependSpace) {
          curCellText += " ";
        }
        curCellText += s;
        curCellRight = Math.max(curCellRight, item.x + item.width);
        if (!curCellText.trim()) curCellX = item.x;
      }
      if (prependSpace) {
        text += " ";
        runs.push({ text: " ", bold: item.bold || void 0, italic: item.italic || void 0 });
      }
      text += s;
      runs.push({ text: s, bold: item.bold || void 0, italic: item.italic || void 0 });
      nonWsXs.push(item.x);
      prev = item;
    }
    const lastCellClean = repairSmallCaps(normalizeReaderText(curCellText));
    if (lastCellClean) {
      cells.push({ text: lastCellClean, x: curCellX, right: curCellRight });
    }
    const cleanText = repairSmallCaps(normalizeReaderText(text));
    const mergedRuns = mergeInlineRuns(runs);
    const hasMixedStyles = mergedRuns.length > 1 && mergedRuns.some((r) => r.bold || r.italic) && mergedRuns.some((r) => !r.bold || !r.italic);
    const nonWsLtr = ltrSorted.filter((i) => i.str.trim().length > 0);
    const sizes = nonWsLtr.map((i) => i.size);
    const first = nonWsLtr[0] ?? ltrSorted[0];
    const last = nonWsLtr[nonWsLtr.length - 1] ?? ltrSorted[ltrSorted.length - 1];
    return {
      text: cleanText,
      x: first.x,
      right: Math.max(...nonWsLtr.map((i) => i.x + i.width), last.x),
      y: first.y,
      size: median(sizes),
      bold: nonWsLtr.filter((i) => i.bold).length > nonWsLtr.length / 2,
      italic: nonWsLtr.filter((i) => i.italic).length > nonWsLtr.length / 2,
      itemXs: nonWsXs.length ? nonWsXs : ltrSorted.map((i) => i.x),
      ...cells.length >= 2 ? { cells } : {},
      ...hasMixedStyles ? { runs: mergedRuns } : {}
    };
  }).filter((l) => l.text.length > 0);
}
function looksLikeTabularBand(rows) {
  const multiCellRows = rows.filter((r) => r.cells && r.cells.length >= 2);
  if (multiCellRows.length < 2) return false;
  const maxCols = Math.max(...multiCellRows.map((r) => r.cells?.length ?? 1));
  const allCells = multiCellRows.flatMap((r) => r.cells ?? []);
  const avgLen = allCells.reduce((sum, c) => sum + c.text.length, 0) / Math.max(1, allCells.length);
  const numericOrUnitCells = allCells.filter(
    (c) => /^(?:[-+]?\$?\d[\d,.]*(?:%|ms|s|kg|mb|gb|km)?|n\/a)$/i.test(c.text.trim())
  ).length;
  const singleWordCells = allCells.filter((c) => c.text.trim().split(/\s+/).length <= 2).length;
  if (numericOrUnitCells >= 2 && avgLen < 22) return true;
  if (maxCols >= 3 && avgLen < 16 && singleWordCells >= allCells.length * 0.7) return true;
  if (avgLen < 13 && singleWordCells >= allCells.length * 0.8) return true;
  return false;
}
function splitMergedColumnLines(lines, pageWidth) {
  if (lines.length < 2 || pageWidth <= 0) return lines;
  const mid = pageWidth / 2;
  const third1 = pageWidth / 3;
  const third2 = pageWidth * 2 / 3;
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.cells || line.cells.length < 2) {
      out.push(line);
      i += 1;
      continue;
    }
    let j = i;
    while (j < lines.length && lines[j].cells && (lines[j].cells?.length ?? 0) >= 2) {
      j += 1;
    }
    const band = lines.slice(i, j);
    if (band.length >= 2 && !looksLikeTabularBand(band)) {
      const canSplit3 = band.length >= 3 && band.every(
        (row) => (row.cells?.length ?? 0) === 3 && row.cells[0].right <= third1 + pageWidth * 0.04 && row.cells[1].x >= third1 - pageWidth * 0.04 && row.cells[1].right <= third2 + pageWidth * 0.04 && row.cells[2].x >= third2 - pageWidth * 0.04
      );
      if (canSplit3) {
        for (const row of band) {
          for (const cell of row.cells) {
            out.push({
              text: cell.text,
              x: cell.x,
              right: cell.right,
              y: row.y,
              size: row.size,
              bold: row.bold,
              italic: row.italic,
              itemXs: [cell.x]
            });
          }
        }
        i = j;
        continue;
      }
      const canSplit2 = band.every((row) => {
        const leftCells = (row.cells ?? []).filter((c) => c.right <= mid + pageWidth * 0.04);
        const rightCells = (row.cells ?? []).filter((c) => c.x >= mid - pageWidth * 0.04);
        return leftCells.length >= 1 && rightCells.length >= 1 && leftCells.length + rightCells.length === (row.cells?.length ?? 0);
      });
      if (canSplit2) {
        for (const row of band) {
          const leftCells = row.cells.filter((c) => c.right <= mid + pageWidth * 0.04);
          const rightCells = row.cells.filter((c) => c.x >= mid - pageWidth * 0.04);
          out.push({
            text: leftCells.map((c) => c.text).join(" "),
            x: leftCells[0].x,
            right: leftCells[leftCells.length - 1].right,
            y: row.y,
            size: row.size,
            bold: row.bold,
            italic: row.italic,
            itemXs: leftCells.map((c) => c.x)
          });
          out.push({
            text: rightCells.map((c) => c.text).join(" "),
            x: rightCells[0].x,
            right: rightCells[rightCells.length - 1].right,
            y: row.y,
            size: row.size,
            bold: row.bold,
            italic: row.italic,
            itemXs: rightCells.map((c) => c.x)
          });
        }
        i = j;
        continue;
      }
    }
    out.push(...band);
    i = j;
  }
  return out;
}
function orderColumns(lines, pageWidth) {
  if (lines.length < 2 || pageWidth <= 0) return lines;
  const prepared = splitMergedColumnLines(lines, pageWidth);
  if (prepared.length < 4) return prepared;
  const mid = pageWidth / 2;
  const third1 = pageWidth / 3;
  const third2 = pageWidth * 2 / 3;
  const spansWide = (l) => {
    const widthRatio = (l.right - l.x) / pageWidth;
    if (widthRatio >= 0.56) return true;
    return l.x < mid - pageWidth * 0.08 && l.right > mid + pageWidth * 0.08;
  };
  const out = [];
  let band = [];
  const flushBand = () => {
    if (!band.length) return;
    const sortY = (arr) => [...arr].sort((a, b) => b.y - a.y);
    if (band.length >= 6) {
      const c1 = band.filter((l) => l.right <= third1 + pageWidth * 0.04);
      const c2 = band.filter(
        (l) => l.x >= third1 - pageWidth * 0.04 && l.right <= third2 + pageWidth * 0.04
      );
      const c3 = band.filter((l) => l.x >= third2 - pageWidth * 0.04);
      const cSet = /* @__PURE__ */ new Set([...c1, ...c2, ...c3]);
      const covered3 = cSet.size;
      if (covered3 >= band.length * 0.85 && c1.length >= 2 && c2.length >= 2 && c3.length >= 2) {
        const uncovered = band.filter((l) => !cSet.has(l));
        const colMaxY = Math.max(...Array.from(cSet).map((l) => l.y));
        const topUncovered = sortY(uncovered.filter((l) => l.y >= colMaxY));
        const botUncovered = sortY(uncovered.filter((l) => l.y < colMaxY));
        const bandText = Array.from(cSet).map((l) => l.text).join(" ");
        out.push(...topUncovered);
        if (isPredominantlyRtl(bandText)) {
          out.push(...sortY(c3), ...sortY(c2), ...sortY(c1));
        } else {
          out.push(...sortY(c1), ...sortY(c2), ...sortY(c3));
        }
        out.push(...botUncovered);
        band = [];
        return;
      }
    }
    if (band.length >= 4) {
      const left = band.filter((l) => l.right <= mid + pageWidth * 0.04);
      const right = band.filter((l) => l.x >= mid - pageWidth * 0.04);
      const coveredSet = /* @__PURE__ */ new Set([...left, ...right]);
      const covered = coveredSet.size;
      if (covered >= band.length * 0.85 && left.length >= 2 && right.length >= 2 && left.length >= band.length * 0.25 && right.length >= band.length * 0.25) {
        const uncovered = band.filter((l) => !coveredSet.has(l));
        const colMaxY = Math.max(...Array.from(coveredSet).map((l) => l.y));
        const topUncovered = sortY(uncovered.filter((l) => l.y >= colMaxY));
        const botUncovered = sortY(uncovered.filter((l) => l.y < colMaxY));
        const bandText = Array.from(coveredSet).map((l) => l.text).join(" ");
        out.push(...topUncovered);
        if (isPredominantlyRtl(bandText)) {
          out.push(...sortY(right), ...sortY(left));
        } else {
          out.push(...sortY(left), ...sortY(right));
        }
        out.push(...botUncovered);
        band = [];
        return;
      }
    }
    out.push(...band);
    band = [];
  };
  for (const line of prepared) {
    if (spansWide(line)) {
      flushBand();
      out.push(line);
    } else {
      band.push(line);
    }
  }
  flushBand();
  return out;
}
function normalizeEdgePattern(text) {
  return text.replace(/\d+/g, "#").replace(/\b[ivxlcdm]+\b/gi, (m) => m.length <= 5 ? "#" : m).replace(/\s+/g, " ").toLowerCase().trim();
}
function collectEdgePatternCounts(pages, bodySize, outlineTitleByPage) {
  const counts = /* @__PURE__ */ new Map();
  for (const p of pages) {
    const normOutline = (outlineTitleByPage?.get(p.pageNumber) || "").toLowerCase().trim();
    const seenOnPage = /* @__PURE__ */ new Set();
    for (const line of p.lines) {
      const isTopEdge = line.y > p.pageHeight * 0.915;
      const isBottomEdge = line.y < p.pageHeight * 0.11;
      if (!isTopEdge && !isBottomEdge) continue;
      const trimmed = line.text.trim();
      const isLargeHeading = bodySize > 0 && line.size >= bodySize * 1.28;
      const matchesOutline = normOutline.length > 2 && trimmed.toLowerCase().includes(normOutline);
      const isGenuineFootnote = isBottomEdge && FOOTNOTE_RE.test(trimmed) && trimmed.length > 16;
      const isWrappedProse = /[\u0900-\u097FA-Za-z]-$/.test(trimmed);
      if (isLargeHeading || matchesOutline || isGenuineFootnote || isWrappedProse) continue;
      if (trimmed.length > 90) continue;
      const key = normalizeEdgePattern(trimmed);
      if (!key || seenOnPage.has(key)) continue;
      seenOnPage.add(key);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}
function filterRunningEdges(lines, pageHeight, bodySize, edgeTextCounts, outlineTitle, stats, options) {
  const normOutline = outlineTitle ? outlineTitle.toLowerCase().trim() : "";
  const precounted = Boolean(options?.precounted);
  return lines.filter((line) => {
    const isTopEdge = line.y > pageHeight * 0.915;
    const isBottomEdge = line.y < pageHeight * 0.11;
    const nearEdge = isTopEdge || isBottomEdge;
    if (!nearEdge) return true;
    const trimmed = line.text.trim();
    const isLargeHeading = bodySize > 0 && line.size >= bodySize * 1.28;
    const matchesOutline = normOutline.length > 2 && trimmed.toLowerCase().includes(normOutline);
    const isGenuineFootnote = isBottomEdge && FOOTNOTE_RE.test(trimmed) && trimmed.length > 16;
    const isWrappedProse = /[\u0900-\u097FA-Za-z]-$/.test(trimmed);
    if (isLargeHeading || matchesOutline || isGenuineFootnote || isWrappedProse) return true;
    const looksLikeFolio = /^[ivxlcdm\d\s\-—–.()[\]]+$/i.test(trimmed) && trimmed.length <= 14 || /^page\s+\d+(\s+of\s+\d+)?$/i.test(trimmed) || /^पृष्ठ\s*\d+$/i.test(trimmed);
    const key = normalizeEdgePattern(trimmed);
    const seen = edgeTextCounts.get(key) ?? 0;
    if (!precounted && trimmed.length <= 90) {
      edgeTextCounts.set(key, seen + 1);
    }
    const looksLikeNumberedRunningHeader = trimmed.length <= 65 && (/(^\d{1,4}\s+[A-Z])|([a-zA-Z]\s+\d{1,4}$)/.test(trimmed) || /(^[ivxlcdm]{1,5}\s+[A-Z])|([a-zA-Z]\s+[ivxlcdm]{1,5}$)/i.test(trimmed));
    const repeated = precounted ? trimmed.length <= 90 && (seen >= 3 || seen >= 2 && looksLikeNumberedRunningHeader || seen >= 2 && !isLargeHeading) : trimmed.length <= 90 && (seen >= 2 || seen >= 1 && looksLikeNumberedRunningHeader);
    const shouldRemove = looksLikeFolio || repeated;
    if (shouldRemove && stats) {
      if (isTopEdge) stats.removedHeaders += 1;
      else stats.removedFooters += 1;
    }
    return !shouldRemove;
  });
}
function getLineTableCells(line) {
  if (line.cells && line.cells.length >= 2) {
    return line.cells;
  }
  const splitParts = line.text.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
  if (splitParts.length >= 2) {
    const anchors = line.itemXs.filter(
      (x, idx, arr) => idx === 0 || x - arr[idx - 1] > line.size * 2
    );
    return splitParts.map((text, idx) => ({
      text,
      x: anchors[idx] ?? line.x + idx * 80,
      right: (anchors[idx] ?? line.x + idx * 80) + text.length * line.size * 0.5
    }));
  }
  return [];
}
function detectTable(lines, startIndex) {
  const candidate = [];
  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i];
    const cells = getLineTableCells(line);
    const hasWideItemGaps = line.itemXs.length >= 2 && line.itemXs.some((x, idx) => idx > 0 && x - line.itemXs[idx - 1] > line.size * 2.2);
    if (cells.length >= 2 && hasWideItemGaps && line.text.length < 220 && !hasMathEquationSyntax(line.text)) {
      candidate.push({ line, cells });
    } else {
      break;
    }
  }
  if (candidate.length < 3) return null;
  const allXs = candidate.flatMap((c) => c.cells.map((cell) => cell.x)).sort((a, b) => a - b);
  const medianSize = median(candidate.map((c) => c.line.size)) || 11;
  const colTol = Math.max(medianSize * 2.2, 24);
  const columnAnchors = [];
  for (const x of allXs) {
    const last = columnAnchors[columnAnchors.length - 1];
    if (last === void 0 || x - last > colTol) {
      columnAnchors.push(x);
    }
  }
  if (columnAnchors.length < 2) return null;
  const width = columnAnchors.length;
  const rows = candidate.map(({ cells }) => {
    const row = Array(width).fill("");
    for (const cell of cells) {
      let bestCol = 0;
      let bestDist = Infinity;
      for (let c = 0; c < columnAnchors.length; c++) {
        const d = Math.abs(cell.x - columnAnchors[c]);
        if (d < bestDist) {
          bestDist = d;
          bestCol = c;
        }
      }
      row[bestCol] = row[bestCol] ? `${row[bestCol]} ${cell.text}` : cell.text;
    }
    return row;
  });
  const nonEmptyCols = /* @__PURE__ */ new Set();
  for (const r of rows) {
    r.forEach((val, idx) => {
      if (val) nonEmptyCols.add(idx);
    });
  }
  if (nonEmptyCols.size < 2) return null;
  return {
    rows,
    consumed: candidate.length
  };
}
function joinLines(parts, ctx) {
  let text = "";
  const joinedRuns = [];
  let hasAnyInlineRun = false;
  for (const part of parts) {
    const chunk = part.text;
    if (part.runs?.length) hasAnyInlineRun = true;
    const partRuns = part.runs?.length ? part.runs : [{ text: chunk, bold: part.bold || void 0, italic: part.italic || void 0 }];
    if (!text) {
      text = chunk;
      joinedRuns.push(...partRuns);
      continue;
    }
    if (/[-\u2010\u00AD]$/.test(text) && /^[\u0900-\u097Fa-zà-öø-ÿ]/i.test(chunk)) {
      if (shouldKeepHyphenOnJoin(text, chunk)) {
        text = text.replace(/[\u2010\u00AD]$/, "-") + chunk;
        joinedRuns.push(...partRuns);
      } else {
        text = text.replace(/[-\u2010\u00AD]$/, "") + chunk;
        if (ctx) ctx.dehyphenatedCount = (ctx.dehyphenatedCount ?? 0) + 1;
        if (joinedRuns.length > 0) {
          const lastRun = joinedRuns[joinedRuns.length - 1];
          lastRun.text = lastRun.text.replace(/[-\u2010\u00AD]$/, "");
        }
        joinedRuns.push(...partRuns);
      }
    } else if (isCjk(text.slice(-1)) && isCjk(chunk.slice(0, 1))) {
      text += chunk;
      joinedRuns.push(...partRuns);
    } else {
      text += " " + chunk;
      joinedRuns.push({ text: " " }, ...partRuns);
    }
  }
  const normalized = text.replace(/\s+/g, " ").trim();
  const mergedRuns = mergeInlineRuns(joinedRuns);
  const diverseRuns = hasAnyInlineRun && mergedRuns.some((r) => r.bold || r.italic) && mergedRuns.some((r) => !r.bold && !r.italic);
  return {
    text: normalized,
    ...diverseRuns ? { runs: mergedRuns } : {}
  };
}
function computeGroupBbox(group) {
  if (!group.length) return void 0;
  const x = Math.round(Math.min(...group.map((l) => l.x)));
  const right = Math.round(Math.max(...group.map((l) => l.right)));
  const top = Math.round(Math.max(...group.map((l) => l.y)));
  const bottom = Math.round(Math.min(...group.map((l) => l.y - l.size)));
  return [x, bottom, Math.max(1, right - x), Math.max(1, top - bottom)];
}
function linesToBlocks(lines, page, ctx, nextId) {
  const blocks = [];
  if (!lines.length) return { blocks, lastLineFull: false, firstLineIndent: false };
  ctx.bodySamples.push(...lines.map((l) => l.size));
  if (ctx.bodySamples.length > 4e3) ctx.bodySamples.splice(0, ctx.bodySamples.length - 4e3);
  ctx.bodySize = median(ctx.bodySamples) || lines[0].size;
  const lineGaps = [];
  for (let i = 1; i < lines.length; i++) {
    const gap = lines[i - 1].y - lines[i].y;
    if (gap > 0) lineGaps.push(gap);
  }
  const baseGap = median(lineGaps) || ctx.bodySize * 1.2;
  const columnRight = Math.max(...lines.map((l) => l.right));
  const columnLeft = Math.min(...lines.map((l) => l.x));
  const columnWidth = Math.max(columnRight - columnLeft, 1);
  const reachesEdge = (line) => line.right >= columnRight - columnWidth * 0.12;
  const pendingListItems = [];
  const flushList = () => {
    if (!pendingListItems.length) return;
    const first = pendingListItems[0];
    blocks.push({
      id: nextId(),
      page,
      type: "list",
      ordered: first.ordered,
      items: first.items,
      dir: first.dir,
      bbox: first.bbox,
      confidence: 1,
      sourceType: "digital",
      ocrEngine: "pdfjs-layout"
    });
    pendingListItems.length = 0;
  };
  const flush = (group2) => {
    if (!group2.length) return;
    const { text, runs } = joinLines(group2, ctx);
    if (!text) return;
    const dir = isPredominantlyRtl(text) ? "rtl" : "ltr";
    const size = median(group2.map((l) => l.size));
    const bold = group2.filter((l) => l.bold).length > group2.length / 2;
    const ratio = ctx.bodySize > 0 ? size / ctx.bodySize : 1;
    const short = text.length <= 140 && group2.length <= 3;
    const bbox = computeGroupBbox(group2);
    if (BULLET_RE.test(text)) {
      const ordered = ORDERED_BULLET_RE.test(text);
      const itemText = text.replace(BULLET_RE, "").trim();
      if (itemText) {
        const currentList = pendingListItems[0];
        if (currentList && currentList.ordered === ordered) {
          currentList.items.push(itemText);
        } else {
          flushList();
          pendingListItems.push({ ordered, items: [itemText], dir, bbox });
        }
        return;
      }
    } else {
      flushList();
    }
    const isMathLine = group2.length === 1 && hasMathEquationSyntax(text);
    const isCaption = CAPTION_RE.test(text) && group2.length <= 3;
    const isHeading = !isMathLine && !isCaption && !BULLET_RE.test(text) && short && (ratio >= 1.18 || bold && ratio >= 1.02) && !/[.,;:]$/.test(text);
    if (isHeading) {
      const level = ratio >= 1.7 ? 1 : ratio >= 1.32 ? 2 : 3;
      blocks.push({
        id: nextId(),
        page,
        type: "heading",
        level,
        text,
        dir,
        bbox,
        confidence: 1,
        sourceType: "digital",
        ocrEngine: "pdfjs-layout",
        ...runs ? { runs } : {}
      });
      return;
    }
    const small = ratio <= 0.85 || isCaption;
    const isFootnote = small && FOOTNOTE_RE.test(text);
    const quote = !small && !isMathLine && !BULLET_RE.test(text) && group2.every((l) => l.x > columnLeft + columnWidth * 0.08) && group2.every((l) => l.right < columnRight - columnWidth * 0.05) && group2.length >= 2;
    const subtype = isMathLine ? "equation" : isCaption ? "caption" : isFootnote ? "footnote" : quote ? "blockquote" : "body";
    blocks.push({
      id: nextId(),
      page,
      type: "paragraph",
      text,
      dir,
      indent: group2[0].x > columnLeft + ctx.bodySize * 0.8,
      quote: quote || void 0,
      small: small || void 0,
      subtype,
      bbox,
      confidence: 1,
      sourceType: "digital",
      ocrEngine: "pdfjs-layout",
      ...runs ? { runs } : {}
    });
  };
  let firstTextLine = null;
  let lastTextLine = null;
  let group = [];
  for (let i = 0; i < lines.length; i++) {
    const table = detectTable(lines, i);
    if (table) {
      flush(group);
      flushList();
      group = [];
      blocks.push({
        id: nextId(),
        page,
        type: "table",
        rows: table.rows,
        confidence: 1,
        sourceType: "digital",
        ocrEngine: "pdfjs-layout"
      });
      i += table.consumed - 1;
      continue;
    }
    const line = lines[i];
    if (!firstTextLine) firstTextLine = line;
    lastTextLine = line;
    const prev = lines[i - 1];
    if (!prev) {
      group = [line];
      continue;
    }
    const gap = prev.y - line.y;
    const columnJump = gap < 0 || gap > baseGap * 2.2;
    const hardGap = gap > baseGap * 1.55;
    const bulletStart = BULLET_RE.test(line.text);
    const mathBreak = hasMathEquationSyntax(line.text) && line.x > columnLeft + ctx.bodySize * 1.4 || hasMathEquationSyntax(prev.text) && prev.x > columnLeft + ctx.bodySize * 1.4;
    const sizeShift = Math.abs(line.size - prev.size) > Math.max(prev.size * 0.28, 1.6) && Math.abs(line.size - prev.size) > 1;
    const prevContinues = reachesEdge(prev);
    const indentStart = line.x > prev.x + Math.max(line.size * 0.7, 4);
    const sentenceBreak = SENTENCE_END_RE.test(prev.text);
    const softBreak = !prevContinues && (indentStart || sentenceBreak && hardGap || sentenceBreak && indentStart);
    if (columnJump || bulletStart || mathBreak || sizeShift || hardGap && !prevContinues || softBreak) {
      flush(group);
      group = [line];
    } else {
      group.push(line);
    }
  }
  flush(group);
  flushList();
  return {
    blocks,
    lastLineFull: lastTextLine ? reachesEdge(lastTextLine) : false,
    firstLineIndent: firstTextLine ? firstTextLine.x > columnLeft + ctx.bodySize * 0.8 : false
  };
}

// src/lib/reader/quality.ts
var DAMAGED_GLYPH_RE = /[\uFFFD\uE000-\uF8FF]/g;
var CORRUPT_CMAP_MIX_RE = /[\u1B00-\u1CFF]/g;
var ORPHAN_MARK_RE = /[\u25CC]/g;
var DEVANAGARI_RE = /[\u0900-\u097F]/;
var DEVANAGARI_MARK_RE = /[\u093E-\u094D\u0962\u0963]/g;
var LATIN_WORD_RE = /[A-Za-zÀ-ÿ]+/g;
var ROMAN_NUMERAL_RE = /^(?:M{0,3})(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/i;
var MATH_VAR_RE = /^(?:dx|dy|dz|dt|sin|cos|tan|cot|sec|csc|log|ln|lim|max|min|mod|abs|det|deg|rad|kg|km|cm|mm|mg|ml|hz|ms|us|ns|[a-zA-Z])$/i;
function glyphDamageRatio(raw) {
  if (!raw) return 0;
  const directDamaged = (raw.match(DAMAGED_GLYPH_RE)?.length ?? 0) + (raw.match(ORPHAN_MARK_RE)?.length ?? 0);
  const hasIndicOrRtl = /[\u0900-\u097F\u0600-\u06FF]/.test(raw);
  const corruptMix = hasIndicOrRtl ? raw.match(CORRUPT_CMAP_MIX_RE)?.length ?? 0 : 0;
  return (directDamaged + corruptMix * 2) / raw.length;
}
function devanagariLooksBroken(text) {
  if (!DEVANAGARI_RE.test(text)) return false;
  const letters = text.match(/[\u0900-\u097F]/g)?.length ?? 0;
  if (letters < 40) return false;
  const marks = text.match(DEVANAGARI_MARK_RE)?.length ?? 0;
  return marks / letters < 0.15;
}
var NON_LATIN_PROSE_RE = /[\u0600-\u06FF]|[\u0900-\u097F]|[\u0980-\u09FF]|[\u0A00-\u0A7F]|[\u0A80-\u0AFF]|[\u0B00-\u0B7F]|[\u0B80-\u0BFF]|[\u0C00-\u0C7F]|[\u0C80-\u0CFF]|[\u0D00-\u0D7F]|[\u3040-\u30FF\u4E00-\u9FFF]/g;
var COMMON_SHORT_LATIN_RE = /^(a|i|an|as|at|be|by|do|go|he|if|in|is|it|me|my|no|of|on|or|so|to|up|us|we|am|hi|ok|mr|ms|dr|st|vs|pm|et|al)$/i;
function garbageScore(text) {
  const trimmed = text.trim();
  if (!trimmed) return 1;
  if (hasMathEquationSyntax(trimmed)) return 0;
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const latin = trimmed.match(LATIN_WORD_RE)?.join("").length ?? 0;
  const nonLatin = trimmed.match(NON_LATIN_PROSE_RE)?.length ?? 0;
  const symbolMatches = trimmed.match(/[=|\\/<>[\]{}~^_`@#$%*+—–\-.;:!?,()'"]/g)?.length ?? 0;
  const alphaCount = latin + nonLatin;
  if (trimmed.length < 8) {
    if (alphaCount === 0) {
      return /^\d{1,5}[.)]?$/.test(trimmed) ? 0 : 0.95;
    }
    if (tokens.length >= 2) {
      const hasCleanMultiCharWord = tokens.some((tok) => {
        const lettersOnly = tok.replace(/[^\u0900-\u097FA-Za-zÀ-ÿ\u0600-\u06FF]/g, "");
        if (lettersOnly.length >= 3) return /^[\u0900-\u097FA-Za-zÀ-ÿ\u0600-\u06FF]+$/.test(tok.replace(/[.,!?:;'"]+$/, ""));
        return false;
      });
      if (!hasCleanMultiCharWord) {
        const allCleanShort = tokens.every((tok) => {
          const cleanTok = tok.replace(/[.,!?:;'"]+$/, "");
          return COMMON_SHORT_LATIN_RE.test(cleanTok) || /^[\u0900-\u097F\u0600-\u06FF]{2,}$/.test(cleanTok) || ROMAN_NUMERAL_RE.test(cleanTok);
        });
        if (!allCleanShort || /\d/.test(trimmed) || symbolMatches >= 2) {
          return 0.85;
        }
      }
    }
    return 0;
  }
  const hardSymbols = trimmed.match(/[=|\\/<>[\]{}~^_`@#$%*+—]/g)?.length ?? 0;
  if (nonLatin / trimmed.length >= 0.4 && latin / trimmed.length < 0.22 && hardSymbols <= 1) {
    return 0;
  }
  if (latin / trimmed.length < 0.2 && nonLatin === 0) {
    return hardSymbols / trimmed.length >= 0.15 || symbolMatches / trimmed.length >= 0.4 ? 0.9 : 0;
  }
  if (tokens.length < 4) {
    if (nonLatin > 0 && latin > 0 && hardSymbols >= 1) return 0.85;
    return 0;
  }
  const upperCount = trimmed.match(/[A-ZÀ-Ý]/g)?.length ?? 0;
  const isAllCapsHeadingLine = latin > 0 && nonLatin === 0 && upperCount / latin >= 0.72;
  let suspicious = 0;
  for (const token of tokens) {
    const word = token.replace(/[^A-Za-zÀ-ÿ]/g, "");
    const indicWord = token.replace(/[^\u0900-\u097F\u0600-\u06FF]/g, "");
    const hasDigit = /\d/.test(token);
    const isSymbolOnly = word.length === 0 && indicWord.length === 0 && !hasDigit;
    const isMixedIndicNoise = indicWord.length > 0 && indicWord.length <= 2 && latin > 0 && hardSymbols >= 1;
    const isStub = word.length > 0 && word.length <= 2 && !COMMON_SHORT_LATIN_RE.test(word) && !ROMAN_NUMERAL_RE.test(word) && !MATH_VAR_RE.test(word);
    const isShout = !isAllCapsHeadingLine && /^[A-Z]{2,4}$/.test(word) && !ROMAN_NUMERAL_RE.test(word);
    const isVowelless = word.length >= 4 && !/[aeiouyAEIOUY]/.test(word) && !ROMAN_NUMERAL_RE.test(word);
    const isOcrMixedCase = !isAllCapsHeadingLine && /^[a-z]{1,3}[A-Z][a-z]{1,5}$/.test(word) && !/^(eBook|iOS|iPad|iPod|iMac|eBay|dBm|kHz|mAh|mEq|pKa|pH)$/i.test(word);
    if (isSymbolOnly || isMixedIndicNoise || isStub || isShout || isVowelless || isOcrMixedCase) {
      suspicious++;
    }
  }
  const symbolDensity = (trimmed.match(/[=|\\/<>[\]{}~^_`@#$%*+]/g)?.length ?? 0) / trimmed.length;
  return Math.min(1, suspicious / tokens.length + symbolDensity * 2);
}
function isGarbageLine(text) {
  return garbageScore(text) >= 0.55;
}
var BOILERPLATE_RE = [
  /\*{3}\s*(START|END) OF (THE|THIS) PROJECT GUTENBERG/i,
  /\*{3}\s*(START|END) OF .*GUTENBERG EBOOK/i,
  /^\s*The Project Gutenberg (EBook|eBook|Etext)/i,
  /Project Gutenberg(-tm| Literary Archive Foundation)?\s+(License|licence)/i,
  /www\.gutenberg\.(org|net)/i,
  /^\s*Produced by .{0,120}(Proofread|Distributed|Online)/i,
  /^\s*(Release Date|Posting Date|Last Updated|Character set encoding|Language)\s*:/i,
  /almost no restrictions whatsoever\. ?You may copy it/i,
  /^\s*(Updated editions will replace|This eBook is for the use of anyone)/i,
  /^\s*(END OF THE PROJECT GUTENBERG|Section \d+\.\s+Information about)/i
];
function isBoilerplate(text) {
  const t = text.trim();
  if (!t) return true;
  return BOILERPLATE_RE.some((re) => re.test(t));
}
function assessPageText(rawLines) {
  const nonEmpty = rawLines.map((l) => l.trim()).filter(Boolean);
  const joined = nonEmpty.join(" ");
  const plain = joined.replace(/\s/g, "");
  if (plain.length < 12) {
    return { unusable: true, glyphDamage: 0, garbageRatio: 0, reason: "empty" };
  }
  const glyphDamage = glyphDamageRatio(joined);
  if (glyphDamage > 0.03) {
    return { unusable: true, glyphDamage, garbageRatio: 0, reason: "glyph-damage" };
  }
  if (devanagariLooksBroken(joined)) {
    return { unusable: true, glyphDamage, garbageRatio: 0, reason: "broken-script" };
  }
  const substantial = nonEmpty.filter((l) => l.length >= 12);
  const badSubstantial = substantial.filter((l) => isGarbageLine(l)).length;
  const garbageRatio = substantial.length ? badSubstantial / substantial.length : 0;
  const badAll = nonEmpty.filter((l) => isGarbageLine(l)).length;
  const overallBadRatio = nonEmpty.length ? badAll / nonEmpty.length : 0;
  if (substantial.length >= 4 && garbageRatio >= 0.5 || substantial.length >= 1 && plain.length < 180 && (garbageRatio >= 0.5 || overallBadRatio >= 0.5) || nonEmpty.length >= 2 && overallBadRatio >= 0.55) {
    return {
      unusable: true,
      glyphDamage,
      garbageRatio: Math.max(garbageRatio, overallBadRatio),
      reason: "ocr-noise"
    };
  }
  return { unusable: false, glyphDamage, garbageRatio, reason: "ok" };
}

// src/lib/reader/extractHeuristics.ts
function inferBookOcrLanguage({
  ocrLanguage,
  metadataLanguage,
  title,
  author,
  sampleTexts = []
}) {
  const explicit = (ocrLanguage || "").trim();
  if (explicit && !/^(auto|und|unknown|default)$/i.test(explicit)) {
    return explicit;
  }
  const meta = (metadataLanguage || "").trim().toLowerCase();
  if (meta && !/^(auto|und|unknown|default)$/i.test(meta)) {
    const base = meta.split(/[-_]/)[0];
    if (base === "en" || base === "eng" || base === "english") return "eng";
    if (base === "hi" || base === "hin" || base === "hindi") return "hin+eng";
    if (base === "ur" || base === "urd" || base === "urdu") return "urd+eng";
    if (base === "ar" || base === "ara" || base === "arabic") return "ara+eng";
    return meta;
  }
  const joinedSamples = sampleTexts.join(" ");
  const sampleDevanagari = joinedSamples.match(/[\u0900-\u097F]/g)?.length ?? 0;
  if (sampleDevanagari >= 6) return "hin+eng";
  const sampleRtl = joinedSamples.match(/[\u0600-\u06FF]/g)?.length ?? 0;
  if (sampleRtl >= 6) {
    return /[ٹڈڑںےہھچپژگ]/.test(joinedSamples) ? "urd+eng" : "ara+eng";
  }
  const sampleLatin = joinedSamples.match(/[A-Za-zÀ-ÿ]/g)?.length ?? 0;
  if (sampleLatin >= 20) return "eng";
  const metaTitle = `${title || ""} ${author || ""}`.trim();
  if (/[\u0900-\u097F]/.test(metaTitle) || /\b(?:hindi|devanagari|sanskrit|marathi|nepali)\b/i.test(metaTitle)) {
    return "hin+eng";
  }
  if (/[\u0600-\u06FF]/.test(metaTitle) || /\b(?:urdu)\b/i.test(metaTitle)) {
    return "urd+eng";
  }
  if (/\b(?:arabic)\b/i.test(metaTitle)) {
    return "ara+eng";
  }
  return "eng";
}

// src/lib/pdf-engine/pdfClassifier.ts
var DEVANAGARI_RE2 = /[\u0900-\u097F]/g;
var ARABIC_URDU_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g;
var LATIN_RE = /[A-Za-z]/g;
function detectPageLanguageHint(text) {
  const clean = text.trim();
  if (!clean) return { scriptProfile: "und", dir: "ltr" };
  const dev = (clean.match(DEVANAGARI_RE2) || []).length;
  const arb = (clean.match(ARABIC_URDU_RE) || []).length;
  const lat = (clean.match(LATIN_RE) || []).length;
  const totalAlpha = dev + arb + lat;
  if (totalAlpha === 0) return { scriptProfile: "und", dir: "ltr" };
  if (arb > dev && arb >= totalAlpha * 0.25) {
    const hasUrduChars = /[پچژگٹڈڑںےہ]/.test(clean);
    return { scriptProfile: hasUrduChars ? "ur" : "ar", dir: "rtl" };
  }
  if (dev >= totalAlpha * 0.2 && lat >= totalAlpha * 0.2) {
    return { scriptProfile: "hi-en", dir: "ltr" };
  }
  if (dev >= totalAlpha * 0.25) {
    return { scriptProfile: "hi", dir: "ltr" };
  }
  return { scriptProfile: "en", dir: "ltr" };
}
function isTabularYBuckets(yBuckets) {
  let multiCellRows = 0;
  let totalCells = 0;
  let shortOrNumericCells = 0;
  for (const row of yBuckets.values()) {
    if (row.length < 2) continue;
    const sorted = [...row].sort((a, b) => a.x - b.x);
    let wideGaps = 0;
    for (let i = 1; i < sorted.length; i++) {
      const prevEnd = sorted[i - 1].x + Math.max(8, sorted[i - 1].width);
      if (sorted[i].x - prevEnd > 22) wideGaps += 1;
    }
    if (wideGaps >= 1) {
      multiCellRows += 1;
      for (const cell of sorted) {
        const clean = cell.str.trim();
        totalCells += 1;
        if (clean.split(/\s+/).length <= 2 && clean.length <= 20 && (/^(?:[-+]?\$?\d[\d,.]*(?:%|ms|s|kg|mb|gb|km)?|n\/a)$/i.test(clean) || clean.length <= 12)) {
          shortOrNumericCells += 1;
        }
      }
    }
  }
  return multiCellRows >= 3 && totalCells >= 6 && shortOrNumericCells >= totalCells * 0.65;
}
function estimatePageColumns(items, pageWidth) {
  if (items.length < 4 || pageWidth <= 0) return 1;
  const leftItems = items.filter((i) => i.x < pageWidth * 0.42 && i.str.trim().length > 1);
  const midItems = items.filter((i) => i.x >= pageWidth * 0.34 && i.x <= pageWidth * 0.66 && i.str.trim().length > 1);
  const rightItems = items.filter((i) => i.x > pageWidth * 0.48 && i.str.trim().length > 1);
  const band3A = items.filter(
    (i) => i.str.trim().length > 2 && i.x < pageWidth * 0.31 && i.x + i.width > pageWidth * 0.35
  );
  const band3B = items.filter(
    (i) => i.str.trim().length > 2 && i.x < pageWidth * 0.64 && i.x + i.width > pageWidth * 0.68
  );
  let dualRowPairs = 0;
  let tripleRowTriples = 0;
  const yBuckets = /* @__PURE__ */ new Map();
  for (const item of items) {
    if (!item.str.trim()) continue;
    const yb = Math.round(item.y / 6) * 6;
    const arr = yBuckets.get(yb) ?? [];
    arr.push(item);
    yBuckets.set(yb, arr);
  }
  if (isTabularYBuckets(yBuckets)) {
    return 1;
  }
  for (const row of yBuckets.values()) {
    if (row.length < 2) continue;
    const sorted = [...row].sort((a, b) => a.x - b.x);
    let wideGaps = 0;
    for (let i = 1; i < sorted.length; i++) {
      const prevEnd = sorted[i - 1].x + Math.max(8, sorted[i - 1].width);
      if (sorted[i].x - prevEnd > pageWidth * 0.045) {
        wideGaps += 1;
      }
    }
    if (wideGaps >= 2) tripleRowTriples += 1;
    else if (wideGaps === 1 && sorted[sorted.length - 1].x > pageWidth * 0.48 && sorted[0].x < pageWidth * 0.42) {
      dualRowPairs += 1;
    }
  }
  if (tripleRowTriples >= 3 && leftItems.length >= 3 && midItems.length >= 3 && rightItems.length >= 3 && band3A.length <= Math.max(2, items.length * 0.12) && band3B.length <= Math.max(2, items.length * 0.12)) {
    return 3;
  }
  if (dualRowPairs >= 3 && leftItems.length >= 3 && rightItems.length >= 3) {
    return 2;
  }
  return 1;
}
function classifyPdfPage(signals) {
  const joined = signals.textSpans.map((i) => i.str).join(" ").trim();
  const nonWsCount = joined.replace(/\s+/g, "").length;
  const quality = assessPageText(signals.rawLines);
  const { scriptProfile, dir } = detectPageLanguageHint(joined);
  const columns = estimatePageColumns(signals.textSpans, signals.pageWidth);
  const hasImages = signals.imageOpCount > 0;
  const yBuckets = /* @__PURE__ */ new Map();
  for (const item of signals.textSpans) {
    if (!item.str.trim()) continue;
    const yb = Math.round(item.y / 6) * 6;
    const arr = yBuckets.get(yb) ?? [];
    arr.push(item);
    yBuckets.set(yb, arr);
  }
  const hasTables = signals.lineRuleCount >= 4 && signals.textSpans.length >= 6 || isTabularYBuckets(yBuckets);
  let classification = "digital";
  let decision = "digital_text";
  let needsOcr = false;
  let confidence = 0.99;
  if (nonWsCount < 25) {
    if (hasImages) {
      classification = "scanned";
      decision = "ocr";
      needsOcr = true;
      confidence = 0.78;
    } else if (signals.textSpans.length === 0) {
      classification = "unreadable";
      decision = "raster_fallback";
      needsOcr = false;
      confidence = 0;
    } else {
      classification = "digital";
      decision = "digital_text";
      needsOcr = false;
      confidence = 0.95;
    }
  } else if (quality.unusable) {
    classification = hasImages ? "scanned" : "mixed";
    decision = hasImages ? "ocr" : "raster_fallback";
    needsOcr = hasImages || quality.reason === "glyph-damage" || quality.reason === "broken-script" || quality.reason === "ocr-noise";
    confidence = Number(Math.max(0.2, 1 - quality.glyphDamage - quality.garbageRatio).toFixed(3));
  } else if (hasImages && nonWsCount < 140) {
    classification = "mixed";
    decision = "hybrid";
    needsOcr = true;
    confidence = 0.85;
  } else {
    classification = "digital";
    decision = "digital_text";
    needsOcr = false;
    confidence = Number(Math.max(0.75, 1 - quality.glyphDamage).toFixed(3));
  }
  return {
    page: signals.pageNumber,
    classification,
    decision,
    columns,
    hasImages,
    hasTables,
    scriptProfile,
    confidence,
    dir,
    needsOcr
  };
}

// src/lib/reader/ocr.ts
var VALID_TESSERACT_CODES = /* @__PURE__ */ new Set([
  "eng",
  "hin",
  "urd",
  "ara",
  "ben",
  "fra",
  "spa",
  "deu",
  "ita",
  "por",
  "rus",
  "tam",
  "tel",
  "guj",
  "pan",
  "mar",
  "kan",
  "mal",
  "nep",
  "san",
  "ori"
]);
var OCR_LANGUAGE_ALIASES = {
  "": "eng+hin",
  auto: "eng+hin",
  und: "eng+hin",
  unknown: "eng+hin",
  default: "eng+hin",
  mixed: "eng+hin",
  hinglish: "eng+hin",
  multilingual: "eng+hin",
  hi: "hin+eng",
  hin: "hin+eng",
  hindi: "hin+eng",
  devanagari: "hin+eng",
  "hi+en": "eng+hin",
  "en+hi": "eng+hin",
  "hin+eng": "eng+hin",
  "eng+hin": "eng+hin",
  en: "eng",
  eng: "eng",
  english: "eng",
  ur: "urd+eng",
  urd: "urd+eng",
  urdu: "urd+eng",
  ar: "ara+eng",
  ara: "ara+eng",
  arabic: "ara+eng",
  bn: "ben+eng",
  ben: "ben+eng",
  bengali: "ben+eng",
  bangla: "ben+eng",
  fr: "fra+eng",
  fra: "fra+eng",
  french: "fra+eng",
  es: "spa+eng",
  spa: "spa+eng",
  spanish: "spa+eng",
  de: "deu+eng",
  deu: "deu+eng",
  german: "deu+eng",
  ta: "tam+eng",
  tam: "tam+eng",
  tamil: "tam+eng",
  te: "tel+eng",
  tel: "tel+eng",
  telugu: "tel+eng",
  gu: "guj+eng",
  guj: "guj+eng",
  gujarati: "guj+eng",
  pa: "pan+eng",
  pan: "pan+eng",
  punjabi: "pan+eng",
  mr: "mar+eng",
  mar: "mar+eng",
  marathi: "mar+eng",
  ne: "nep+eng",
  nep: "nep+eng",
  nepali: "nep+eng",
  sa: "san+eng",
  san: "san+eng",
  sanskrit: "san+eng"
};
function resolveOcrLanguage(input) {
  const raw = (input || "").trim().toLowerCase();
  if (!raw) return "eng+hin";
  if (OCR_LANGUAGE_ALIASES[raw]) {
    return OCR_LANGUAGE_ALIASES[raw];
  }
  if (raw.includes("+")) {
    const parts = raw.split("+").map((part) => {
      const clean = part.trim().split(/[-_]/)[0];
      if (!clean || clean === "und" || clean === "auto" || clean === "unknown") return "";
      const mapped = OCR_LANGUAGE_ALIASES[clean];
      if (mapped) return mapped.split("+")[0];
      return VALID_TESSERACT_CODES.has(clean) ? clean : "";
    }).filter(Boolean);
    const unique = Array.from(new Set(parts));
    if (unique.length > 0) return unique.join("+");
  }
  const base = raw.split(/[-_]/)[0];
  if (OCR_LANGUAGE_ALIASES[base]) {
    return OCR_LANGUAGE_ALIASES[base];
  }
  if (VALID_TESSERACT_CODES.has(base)) {
    return base;
  }
  return "eng+hin";
}
function despeckleRgba(rgba, width, height) {
  const totalPixels = Math.max(0, width * height);
  const out = new Uint8ClampedArray(totalPixels * 4);
  if (totalPixels === 0 || rgba.length < totalPixels * 4) return out;
  out.set(rgba.subarray(0, totalPixels * 4));
  if (width < 3 || height < 3) return out;
  const getLum = (idx) => {
    const p = idx * 4;
    return 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  };
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const cIdx = y * width + x;
      const center = getLum(cIdx);
      const isDark = center < 110;
      const isBright = center > 200;
      if (!isDark && !isBright) continue;
      let oppositeCount = 0;
      let neighborSum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nl = getLum((y + dy) * width + (x + dx));
          neighborSum += nl;
          if (isDark && nl > 195) oppositeCount += 1;
          else if (isBright && nl < 110) oppositeCount += 1;
        }
      }
      if (oppositeCount >= 7) {
        const replacement = Math.min(255, Math.max(0, Math.round(neighborSum / 8)));
        const p = cIdx * 4;
        out[p] = replacement;
        out[p + 1] = replacement;
        out[p + 2] = replacement;
      }
    }
  }
  return out;
}
function estimateSkewAngle(gray, width, height) {
  if (width < 64 || height < 64 || gray.length < width * height) return 0;
  const step = Math.max(1, Math.floor(Math.max(width, height) / 280));
  const sw = Math.max(16, Math.floor(width / step));
  const sh = Math.max(16, Math.floor(height / step));
  const inkCoords = [];
  const cx = sw / 2;
  const cy = sh / 2;
  for (let y = 0; y < sh; y++) {
    const sy = Math.min(height - 1, y * step);
    for (let x = 0; x < sw; x++) {
      const sx = Math.min(width - 1, x * step);
      if (gray[sy * width + sx] < 145) {
        inkCoords.push({ x: x - cx, y: y - cy });
      }
    }
  }
  if (inkCoords.length < 40) return 0;
  const scoreAngle = (deg) => {
    const rad = deg * Math.PI / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    const bins = new Int32Array(sh + 24);
    const offset = Math.floor(cy) + 12;
    for (const pt of inkCoords) {
      const ry = Math.round(-pt.x * sinA + pt.y * cosA) + offset;
      if (ry >= 0 && ry < bins.length) bins[ry] += 1;
    }
    let energy = 0;
    for (let i = 0; i < bins.length; i++) {
      energy += bins[i] * bins[i];
    }
    return energy;
  };
  const zeroScore = scoreAngle(0);
  let bestAngle = 0;
  let bestScore = zeroScore;
  for (let deg = -6; deg <= 6; deg += 0.5) {
    if (deg === 0) continue;
    const s = scoreAngle(deg);
    if (s > bestScore) {
      bestScore = s;
      bestAngle = deg;
    }
  }
  if (Math.abs(bestAngle) < 1 || bestScore < zeroScore * 1.12) {
    return 0;
  }
  return bestAngle;
}
function deskewRgba(rgba, width, height, angleDeg) {
  const totalPixels = Math.max(0, width * height);
  const out = new Uint8ClampedArray(totalPixels * 4);
  if (totalPixels === 0 || rgba.length < totalPixels * 4) return out;
  if (Math.abs(angleDeg) < 0.75) {
    out.set(rgba.subarray(0, totalPixels * 4));
    return out;
  }
  const rad = -angleDeg * Math.PI / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  for (let y = 0; y < height; y++) {
    const dy = y - cy;
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const sx = dx * cosA + dy * sinA + cx;
      const sy = -dx * sinA + dy * cosA + cy;
      const dstIdx = (y * width + x) * 4;
      if (sx < 0 || sx >= width - 1 || sy < 0 || sy >= height - 1) {
        out[dstIdx] = 255;
        out[dstIdx + 1] = 255;
        out[dstIdx + 2] = 255;
        out[dstIdx + 3] = 255;
        continue;
      }
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      const i00 = (y0 * width + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + width * 4;
      const i11 = i01 + 4;
      for (let c = 0; c < 3; c++) {
        const v00 = rgba[i00 + c];
        const v10 = rgba[i10 + c];
        const v01 = rgba[i01 + c];
        const v11 = rgba[i11 + c];
        const top = v00 + (v10 - v00) * fx;
        const bot = v01 + (v11 - v01) * fx;
        out[dstIdx + c] = Math.min(255, Math.max(0, Math.round(top + (bot - top) * fy)));
      }
      out[dstIdx + 3] = 255;
    }
  }
  return out;
}
function preprocessRgbaForOcr(rgba, width, height) {
  const totalPixels = Math.max(0, width * height);
  const out = new Uint8ClampedArray(totalPixels * 4);
  if (totalPixels === 0 || rgba.length < totalPixels * 4) return out;
  const gray = new Uint8Array(totalPixels);
  const hist = new Uint32Array(256);
  for (let i = 0, p = 0; i < totalPixels; i++, p += 4) {
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const lum = Math.min(255, Math.max(0, Math.round(0.299 * r + 0.587 * g + 0.114 * b)));
    gray[i] = lum;
    hist[lum] += 1;
  }
  const lowTarget = Math.floor(totalPixels * 0.02);
  const highTarget = Math.floor(totalPixels * 0.98);
  let acc = 0;
  let low = 0;
  let high = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= lowTarget) {
      low = v;
      break;
    }
  }
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= highTarget) {
      high = v;
      break;
    }
  }
  const sortedBoundsGap = high - low;
  if (sortedBoundsGap < 28) {
    const inkCutoff = Math.max(0, low - 18);
    let inkOutliers = 0;
    for (let i = 0; i < totalPixels; i++) {
      if (gray[i] < inkCutoff) inkOutliers += 1;
    }
    if (inkOutliers <= totalPixels * 15e-4) {
      for (let i = 0, p = 0; i < totalPixels; i++, p += 4) {
        out[p] = 255;
        out[p + 1] = 255;
        out[p + 2] = 255;
        out[p + 3] = 255;
      }
      return out;
    }
  }
  const span = Math.max(28, sortedBoundsGap);
  const stretched = new Uint8Array(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    const norm = Math.round((gray[i] - low) * 255 / span);
    stretched[i] = Math.min(255, Math.max(0, norm));
  }
  let sum = 0;
  for (let i = 0; i < totalPixels; i++) sum += stretched[i];
  const mean = sum / totalPixels;
  const darkBias = mean < 140 ? 18 : 0;
  for (let i = 0, p = 0; i < totalPixels; i++, p += 4) {
    let val = stretched[i] + darkBias;
    if (val > 232) val = 255;
    else if (val < 36) val = 0;
    else {
      val = Math.min(255, Math.max(0, Math.round((val - 128) * 1.15 + 134)));
    }
    out[p] = val;
    out[p + 1] = val;
    out[p + 2] = val;
    out[p + 3] = 255;
  }
  if (width >= 64 && height >= 64) {
    const despeckled = despeckleRgba(out, width, height);
    const skewDeg = estimateSkewAngle(stretched, width, height);
    return skewDeg !== 0 ? deskewRgba(despeckled, width, height, skewDeg) : despeckled;
  }
  return out;
}

// src/lib/pdf-engine/pngEncoder.ts
import zlib from "node:zlib";
var CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buf) {
  let c = 4294967295;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 255] ^ c >>> 8;
  }
  return (c ^ 4294967295) >>> 0;
}
function makeChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBytes, data, crcBuf]);
}
function normalizeImageToRgba(params) {
  const { data, width, height, kind } = params;
  const pixelCount = Math.max(1, width * height);
  const rgba = new Uint8ClampedArray(pixelCount * 4);
  if (data.length === pixelCount * 4) {
    rgba.set(data);
    return rgba;
  }
  if (data.length === pixelCount * 3) {
    for (let p = 0; p < pixelCount; p++) {
      const s = p * 3;
      const d = p * 4;
      rgba[d] = data[s];
      rgba[d + 1] = data[s + 1];
      rgba[d + 2] = data[s + 2];
      rgba[d + 3] = 255;
    }
    return rgba;
  }
  if (data.length === pixelCount) {
    for (let p = 0; p < pixelCount; p++) {
      const v = data[p];
      const d = p * 4;
      rgba[d] = v;
      rgba[d + 1] = v;
      rgba[d + 2] = v;
      rgba[d + 3] = 255;
    }
    return rgba;
  }
  if (kind === 1 || data.length < pixelCount) {
    const bytesPerRow = Math.ceil(width / 8);
    for (let y = 0; y < height; y++) {
      const rowStart = y * bytesPerRow;
      for (let x = 0; x < width; x++) {
        const byteIdx = rowStart + (x >> 3);
        const bitIdx = 7 - (x & 7);
        const bit = byteIdx < data.length ? data[byteIdx] >> bitIdx & 1 : 1;
        const val = bit ? 255 : 0;
        const d = (y * width + x) * 4;
        rgba[d] = val;
        rgba[d + 1] = val;
        rgba[d + 2] = val;
        rgba[d + 3] = 255;
      }
    }
    return rgba;
  }
  return rgba;
}
function encodeRgbaToPngBuffer(rgba, width, height) {
  if (width <= 0 || height <= 0) {
    throw new Error("PNG width and height must be positive integers.");
  }
  const expected = width * height * 4;
  if (rgba.length < expected) {
    throw new Error(`RGBA buffer too short: expected ${expected}, got ${rgba.length}`);
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const rawScanlines = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const outRow = y * (stride + 1);
    rawScanlines[outRow] = 0;
    const inRow = y * stride;
    Buffer.from(rgba.buffer, rgba.byteOffset + inRow, stride).copy(rawScanlines, outRow + 1);
  }
  const compressed = zlib.deflateSync(rawScanlines, { level: 3 });
  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0))
  ]);
}

// src/lib/pdf-engine/ocrAdapter.ts
function resolveOcrProvider(explicit) {
  if (explicit) return explicit;
  const raw = (process.env.OCR_PROVIDER || "auto").trim().toLowerCase();
  if (raw === "document-ai" || raw === "tesseract" || raw === "none" || raw === "auto") {
    return raw;
  }
  return "auto";
}
var workerPool = /* @__PURE__ */ new Map();
async function resetTesseractWorker(langHint) {
  const tessLang = resolveOcrLanguage(langHint);
  const existing = workerPool.get(tessLang);
  workerPool.delete(tessLang);
  if (existing) {
    try {
      const entry = await existing;
      await entry.worker.terminate();
    } catch {
    }
  }
}
async function getTesseractWorker(langHint) {
  const tessLang = resolveOcrLanguage(langHint);
  let entryPromise = workerPool.get(tessLang);
  if (!entryPromise) {
    entryPromise = (async () => {
      const { createWorker } = await import("tesseract.js");
      let worker;
      const workerOpts = {
        cachePath: "/tmp/shaverse-tessdata",
        logger: () => {
        },
        errorHandler: () => {
        }
      };
      try {
        worker = await createWorker(tessLang, 1, workerOpts);
      } catch {
        worker = await createWorker("eng", 1, workerOpts);
      }
      return { lang: tessLang, worker, lastUsed: Date.now() };
    })();
    workerPool.set(tessLang, entryPromise);
    entryPromise.catch(() => {
      if (workerPool.get(tessLang) === entryPromise) {
        workerPool.delete(tessLang);
      }
    });
  }
  const pooled = await entryPromise;
  pooled.lastUsed = Date.now();
  return pooled;
}
async function tryDocumentAiOcr(pngBuffer) {
  const processorName = process.env.DOCUMENT_AI_PROCESSOR_NAME?.trim();
  const accessToken = process.env.DOCUMENT_AI_ACCESS_TOKEN?.trim();
  if (!processorName || !accessToken) return null;
  const endpoint = `https://documentai.googleapis.com/v1/${processorName.replace(/^\/+/, "")}:process`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25e3);
  try {
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify({
        rawDocument: {
          content: pngBuffer.toString("base64"),
          mimeType: "image/png"
        }
      }),
      signal: controller.signal
    });
    if (!resp.ok) {
      return null;
    }
    const payload = await resp.json();
    const fullText = payload.document?.text ?? "";
    const paragraphs = [];
    const docPages = payload.document?.pages ?? [];
    for (const p of docPages) {
      for (const para of p.paragraphs ?? []) {
        const segs = para.layout?.textAnchor?.textSegments ?? [];
        const text = segs.map((s) => fullText.slice(Number(s.startIndex || 0), Number(s.endIndex || 0))).join(" ").replace(/\s+/g, " ").trim();
        if (!text) continue;
        const conf = typeof para.layout?.confidence === "number" ? para.layout.confidence : 0.9;
        paragraphs.push({ text, confidence: Math.max(0, Math.min(1, conf)) });
      }
    }
    if (paragraphs.length === 0 && fullText.trim()) {
      for (const chunk of fullText.split(/\n{2,}/)) {
        const clean = chunk.replace(/\s+/g, " ").trim();
        if (clean) paragraphs.push({ text: clean, confidence: 0.85 });
      }
    }
    const avgConfidence = paragraphs.length > 0 ? paragraphs.reduce((acc, p) => acc + p.confidence, 0) / paragraphs.length : 0;
    return { paragraphs, avgConfidence, ocrEngine: "document-ai" };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
async function recognizePngWithRetry(params) {
  const { pngBuffer, languageHint, timeoutMs } = params;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const pooled = await getTesseractWorker(languageHint);
      let timeoutId;
      const recognizePromise = pooled.worker.recognize(pngBuffer);
      const timeoutPromise = new Promise((resolve) => {
        timeoutId = setTimeout(() => resolve(null), timeoutMs);
      });
      const res = await Promise.race([recognizePromise, timeoutPromise]).finally(() => {
        if (timeoutId) clearTimeout(timeoutId);
      });
      if (!res) {
        return { res: null, timedOut: true };
      }
      return { res, timedOut: false };
    } catch (err) {
      await resetTesseractWorker(languageHint);
      if (attempt === 1) {
        return { res: null, timedOut: false, error: err };
      }
    }
  }
  return { res: null, timedOut: false };
}
async function runServerOcrOnImages(params) {
  const { images, languageHint, timeoutMs = 25e3 } = params;
  const providerMode = resolveOcrProvider(params.provider);
  if (providerMode === "none") {
    return {
      paragraphs: [],
      avgConfidence: 0,
      ocrEngine: "tesseract-lstm",
      warning: "OCR skipped because OCR_PROVIDER is configured as none."
    };
  }
  if (!images || images.length === 0) {
    return {
      paragraphs: [],
      avgConfidence: 0,
      ocrEngine: "tesseract-lstm",
      warning: "No raster images available for OCR on this page."
    };
  }
  const allParagraphs = [];
  let usedEngine = "tesseract-lstm";
  for (const img of images) {
    let pngBuffer;
    if (img.pngBuffer && img.pngBuffer.length > 0) {
      pngBuffer = img.pngBuffer;
    } else {
      if (img.width < 16 || img.height < 16) continue;
      const rgba = normalizeImageToRgba(img);
      const enhanced = preprocessRgbaForOcr(rgba, img.width, img.height);
      pngBuffer = encodeRgbaToPngBuffer(enhanced, img.width, img.height);
    }
    if (providerMode === "auto" || providerMode === "document-ai") {
      const docAi = await tryDocumentAiOcr(pngBuffer);
      if (docAi && docAi.paragraphs.length > 0) {
        usedEngine = "document-ai";
        allParagraphs.push(...docAi.paragraphs);
        continue;
      }
      if (providerMode === "document-ai") {
        return {
          paragraphs: allParagraphs,
          avgConfidence: allParagraphs.length > 0 ? allParagraphs.reduce((s, p) => s + p.confidence, 0) / allParagraphs.length : 0,
          ocrEngine: "document-ai",
          warning: "Document AI OCR requested but credentials or response unavailable."
        };
      }
    }
    const { res, timedOut, error } = await recognizePngWithRetry({
      pngBuffer,
      languageHint,
      timeoutMs
    });
    if (timedOut) {
      return {
        paragraphs: allParagraphs,
        avgConfidence: allParagraphs.length > 0 ? allParagraphs.reduce((s, p) => s + p.confidence, 0) / allParagraphs.length : 0,
        ocrEngine: usedEngine,
        warning: "OCR recognition timed out on a complex scanned image."
      };
    }
    if (error || !res) {
      return {
        paragraphs: allParagraphs,
        avgConfidence: allParagraphs.length > 0 ? allParagraphs.reduce((s, p) => s + p.confidence, 0) / allParagraphs.length : 0,
        ocrEngine: usedEngine,
        warning: `OCR fallback warning: ${error instanceof Error ? error.message : String(error ?? "unknown")}`
      };
    }
    const rawText = String(res.data?.text || "");
    const pageConf = typeof res.data?.confidence === "number" ? Math.max(0, Math.min(1, res.data.confidence / 100)) : 0.72;
    const dataParagraphs = res.data?.paragraphs;
    if (Array.isArray(dataParagraphs) && dataParagraphs.length > 0) {
      for (const p of dataParagraphs) {
        const clean = (p.text || "").replace(/\s*\n\s*/g, " ").trim();
        if (!clean) continue;
        const conf = typeof p.confidence === "number" ? Math.max(0, Math.min(1, p.confidence / 100)) : pageConf;
        allParagraphs.push({
          text: clean,
          confidence: conf,
          bbox: p.bbox ? [
            p.bbox.x0,
            p.bbox.y0,
            Math.max(0, p.bbox.x1 - p.bbox.x0),
            Math.max(0, p.bbox.y1 - p.bbox.y0)
          ] : void 0
        });
      }
    } else {
      for (const chunk of rawText.split(/\n{2,}/)) {
        const clean = chunk.replace(/\s*\n\s*/g, " ").trim();
        if (clean) {
          allParagraphs.push({ text: clean, confidence: pageConf });
        }
      }
    }
  }
  const avgConfidence = allParagraphs.length > 0 ? allParagraphs.reduce((acc, p) => acc + p.confidence, 0) / allParagraphs.length : 0;
  return {
    paragraphs: allParagraphs,
    avgConfidence,
    ocrEngine: usedEngine
  };
}

// src/lib/pdf-engine/nodePageRasterizer.ts
import { execFile } from "node:child_process";
import crypto5 from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path2 from "node:path";
import { promisify } from "node:util";
var execFileAsync = promisify(execFile);
var cachedPdftoppmAvailable = null;
async function isPdftoppmAvailable() {
  if (cachedPdftoppmAvailable !== null) return cachedPdftoppmAvailable;
  try {
    await execFileAsync("pdftoppm", ["-v"], { timeout: 2e3 });
    cachedPdftoppmAvailable = true;
  } catch (err) {
    const code = err?.code;
    cachedPdftoppmAvailable = code !== "ENOENT" && code !== void 0 && code !== "EACCES" ? false : false;
  }
  return cachedPdftoppmAvailable;
}
function mulCtm(a, b) {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5]
  ];
}
function invertAffine2x3(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-8) return null;
  const invDet = 1 / det;
  const a = m[3] * invDet;
  const b = -m[1] * invDet;
  const c = -m[2] * invDet;
  const d = m[0] * invDet;
  const e = -(a * m[4] + c * m[5]);
  const f = -(b * m[4] + d * m[5]);
  return [a, b, c, d, e, f];
}
function fetchPdfjsPageImage(page, imgName) {
  return new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(null), 1500);
    try {
      if (typeof page.objs.has === "function" && page.objs.has(imgName)) {
        clearTimeout(timeout);
        const val = page.objs.get(imgName);
        if (val?.data && val.width && val.height) {
          resolve({ data: new Uint8Array(val.data), width: val.width, height: val.height, kind: val.kind });
        } else {
          resolve(null);
        }
        return;
      }
      page.objs.get(imgName, (val) => {
        clearTimeout(timeout);
        const rec = val;
        if (rec?.data && rec.width && rec.height) {
          resolve({
            data: new Uint8Array(rec.data),
            width: rec.width,
            height: rec.height,
            kind: rec.kind
          });
        } else {
          resolve(null);
        }
      });
    } catch {
      clearTimeout(timeout);
      resolve(null);
    }
  });
}
async function rasterizePdfPageInNode(params) {
  const { page, OPS, pageNumber, pageWidth, pageHeight, pdfBytes, dpi = 200, forceFullPageRender = false } = params;
  const placedOps = [];
  try {
    const ops = await page.getOperatorList();
    const stack = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray?.[i] ?? [];
      if (fn === OPS.save) {
        stack.push([...ctm]);
      } else if (fn === OPS.restore) {
        ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform && args.length >= 6) {
        const m = [
          Number(args[0]) || 0,
          Number(args[1]) || 0,
          Number(args[2]) || 0,
          Number(args[3]) || 0,
          Number(args[4]) || 0,
          Number(args[5]) || 0
        ];
        ctm = mulCtm(m, ctm);
      } else if (fn === OPS.paintImageXObject || fn === OPS.paintImageMaskXObject) {
        if (typeof args[0] === "string") {
          placedOps.push({ ctm: [...ctm], name: args[0] });
        }
      } else if (fn === OPS.paintInlineImageXObject) {
        const rec = args[0];
        if (rec?.data && rec.width && rec.height) {
          placedOps.push({
            ctm: [...ctm],
            inlinePayload: {
              data: new Uint8Array(rec.data),
              width: rec.width,
              height: rec.height,
              kind: rec.kind
            }
          });
        }
      }
    }
  } catch {
  }
  if ((forceFullPageRender || placedOps.length === 0) && pdfBytes && await isPdftoppmAvailable()) {
    const tmpBase = path2.join(os.tmpdir(), "shaverse-pdftoppm");
    sanitizeLocalTempDir(tmpBase);
    const jobTag = crypto5.randomUUID();
    const pdfPath = resolveSafeCachePath(tmpBase, `${jobTag}.pdf`);
    const outPrefix = resolveSafeCachePath(tmpBase, `${jobTag}_p${pageNumber}`);
    try {
      fs2.writeFileSync(pdfPath, pdfBytes, { mode: 384 });
      await execFileAsync(
        "pdftoppm",
        ["-png", "-r", String(dpi), "-f", String(pageNumber), "-l", String(pageNumber), "-singlefile", pdfPath, outPrefix],
        { timeout: 2e4 }
      );
      const pngPath = `${outPrefix}.png`;
      if (fs2.existsSync(pngPath)) {
        const pngBuffer = fs2.readFileSync(pngPath);
        return {
          rasterized: true,
          method: "pdftoppm",
          images: [{ data: new Uint8Array(0), width: 1, height: 1, pngBuffer }]
        };
      }
    } catch {
    } finally {
      try {
        if (fs2.existsSync(pdfPath)) fs2.unlinkSync(pdfPath);
        if (fs2.existsSync(`${outPrefix}.png`)) fs2.unlinkSync(`${outPrefix}.png`);
      } catch {
      }
    }
  }
  if (placedOps.length === 0) {
    return {
      rasterized: false,
      method: "unavailable",
      images: [],
      warning: `Page ${pageNumber} requires full-page rasterization, but no raster XObjects or native pdftoppm binary were present.`
    };
  }
  const resolvedOps = [];
  for (const op of placedOps.slice(0, 12)) {
    const payload = op.inlinePayload ?? (op.name ? await fetchPdfjsPageImage(page, op.name) : null);
    if (payload && payload.width >= 16 && payload.height >= 16) {
      resolvedOps.push({ ctm: op.ctm, payload });
    }
  }
  if (resolvedOps.length === 0) {
    return {
      rasterized: false,
      method: "unavailable",
      images: []
    };
  }
  if (resolvedOps.length === 1 && !forceFullPageRender) {
    const [a, b, c, d] = resolvedOps[0].ctm;
    const isUpright = Math.abs(b) < 1e-3 && Math.abs(c) < 1e-3 && a > 0 && d > 0;
    if (isUpright) {
      return {
        rasterized: true,
        method: "xobject-direct",
        images: [resolvedOps[0].payload]
      };
    }
  }
  const baseScale = Math.min(2.6, Math.max(1.2, dpi / 72));
  const targetW = Math.min(1800, Math.max(200, Math.round(pageWidth * baseScale)));
  const targetH = Math.min(2400, Math.max(200, Math.round(pageHeight * baseScale)));
  const scaleX = targetW / Math.max(1, pageWidth);
  const scaleY = targetH / Math.max(1, pageHeight);
  const canvas = new Uint8ClampedArray(targetW * targetH * 4);
  canvas.fill(255);
  for (const { ctm, payload } of resolvedOps) {
    const srcRgba = normalizeImageToRgba(payload);
    const inv = invertAffine2x3(ctm);
    if (!inv) continue;
    const corners = [
      [ctm[4], ctm[5]],
      [ctm[0] + ctm[4], ctm[1] + ctm[5]],
      [ctm[2] + ctm[4], ctm[3] + ctm[5]],
      [ctm[0] + ctm[2] + ctm[4], ctm[1] + ctm[3] + ctm[5]]
    ];
    const minPdfX = Math.max(0, Math.min(...corners.map((p) => p[0])));
    const maxPdfX = Math.min(pageWidth, Math.max(...corners.map((p) => p[0])));
    const minPdfY = Math.max(0, Math.min(...corners.map((p) => p[1])));
    const maxPdfY = Math.min(pageHeight, Math.max(...corners.map((p) => p[1])));
    const pxStart = Math.max(0, Math.floor(minPdfX * scaleX));
    const pxEnd = Math.min(targetW - 1, Math.ceil(maxPdfX * scaleX));
    const pyStart = Math.max(0, Math.floor((pageHeight - maxPdfY) * scaleY));
    const pyEnd = Math.min(targetH - 1, Math.ceil((pageHeight - minPdfY) * scaleY));
    for (let py = pyStart; py <= pyEnd; py++) {
      const pdfY = pageHeight - (py + 0.5) / scaleY;
      for (let px = pxStart; px <= pxEnd; px++) {
        const pdfX = (px + 0.5) / scaleX;
        const u = inv[0] * pdfX + inv[2] * pdfY + inv[4];
        const v = inv[1] * pdfX + inv[3] * pdfY + inv[5];
        if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
        const sx = Math.min(payload.width - 1, Math.floor(u * payload.width));
        const sy = Math.min(payload.height - 1, Math.floor((1 - v) * payload.height));
        const sIdx = (sy * payload.width + sx) * 4;
        const alpha = srcRgba[sIdx + 3] / 255;
        if (alpha <= 0.01) continue;
        const dIdx = (py * targetW + px) * 4;
        if (alpha >= 0.99) {
          canvas[dIdx] = srcRgba[sIdx];
          canvas[dIdx + 1] = srcRgba[sIdx + 1];
          canvas[dIdx + 2] = srcRgba[sIdx + 2];
          canvas[dIdx + 3] = 255;
        } else {
          canvas[dIdx] = Math.round(srcRgba[sIdx] * alpha + canvas[dIdx] * (1 - alpha));
          canvas[dIdx + 1] = Math.round(srcRgba[sIdx + 1] * alpha + canvas[dIdx + 1] * (1 - alpha));
          canvas[dIdx + 2] = Math.round(srcRgba[sIdx + 2] * alpha + canvas[dIdx + 2] * (1 - alpha));
          canvas[dIdx + 3] = 255;
        }
      }
    }
  }
  return {
    rasterized: true,
    method: "ctm-composite",
    images: [{ data: canvas, width: targetW, height: targetH, kind: 3 }]
  };
}

// src/lib/pdf-engine/pdfToUnicode.ts
import zlib2 from "node:zlib";
function decodeUtf16BeHex(hex) {
  const clean = hex.replace(/\s+/g, "");
  if (!clean) return "";
  const padded = clean.length % 4 === 0 ? clean : clean.padStart(Math.ceil(clean.length / 4) * 4, "0");
  const units = [];
  for (let i = 0; i < padded.length; i += 4) {
    const val = Number.parseInt(padded.slice(i, i + 4), 16);
    if (Number.isFinite(val) && val !== 0) {
      units.push(val);
    }
  }
  return units.length > 0 ? String.fromCharCode(...units) : "";
}
function parseToUnicodeCMapStream(cmapText) {
  const map = /* @__PURE__ */ new Map();
  const codeLengthsSet = /* @__PURE__ */ new Set();
  const csBlocks = cmapText.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g);
  for (const blk of csBlocks) {
    const hexTokens = Array.from(blk[1].matchAll(/<([0-9A-Fa-f\s]+)>/g));
    for (const tok of hexTokens) {
      const len = tok[1].replace(/\s+/g, "").length;
      if (len >= 2 && len % 2 === 0) {
        codeLengthsSet.add(len / 2);
      }
    }
  }
  const bfCharBlocks = cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g);
  for (const blk of bfCharBlocks) {
    const pairs = blk[1].matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>/g);
    for (const pair of pairs) {
      const srcClean = pair[1].replace(/\s+/g, "");
      const code = Number.parseInt(srcClean, 16);
      if (!Number.isFinite(code)) continue;
      if (srcClean.length >= 2 && srcClean.length % 2 === 0) {
        codeLengthsSet.add(srcClean.length / 2);
      }
      const unicode = decodeUtf16BeHex(pair[2]);
      if (unicode) {
        map.set(code, unicode);
      }
    }
  }
  const bfRangeBlocks = cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g);
  for (const blk of bfRangeBlocks) {
    const body = blk[1];
    const arrayRanges = body.matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*\[([\s\S]*?)\]/g);
    for (const rng of arrayRanges) {
      const loClean = rng[1].replace(/\s+/g, "");
      const hiClean = rng[2].replace(/\s+/g, "");
      const lo = Number.parseInt(loClean, 16);
      const hi = Number.parseInt(hiClean, 16);
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo || hi - lo > 4096) continue;
      if (loClean.length >= 2 && loClean.length % 2 === 0) {
        codeLengthsSet.add(loClean.length / 2);
      }
      const dsts = Array.from(rng[3].matchAll(/<([0-9A-Fa-f\s]+)>/g));
      for (let idx = 0; idx < dsts.length && lo + idx <= hi; idx++) {
        const unicode = decodeUtf16BeHex(dsts[idx][1]);
        if (unicode) map.set(lo + idx, unicode);
      }
    }
    const strippedBody = body.replace(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*\[[\s\S]*?\]/g, "");
    const directRanges = strippedBody.matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>/g);
    for (const rng of directRanges) {
      const loClean = rng[1].replace(/\s+/g, "");
      const hiClean = rng[2].replace(/\s+/g, "");
      const dstClean = rng[3].replace(/\s+/g, "");
      const lo = Number.parseInt(loClean, 16);
      const hi = Number.parseInt(hiClean, 16);
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo || hi - lo > 4096) continue;
      if (loClean.length >= 2 && loClean.length % 2 === 0) {
        codeLengthsSet.add(loClean.length / 2);
      }
      const basePrefix = dstClean.slice(0, Math.max(0, dstClean.length - 4));
      const startUnit = Number.parseInt(dstClean.slice(-4), 16);
      if (!Number.isFinite(startUnit)) continue;
      for (let c = lo; c <= hi; c++) {
        const offset = c - lo;
        const unitHex = (startUnit + offset).toString(16).toUpperCase().padStart(4, "0");
        const unicode = decodeUtf16BeHex(basePrefix + unitHex);
        if (unicode) map.set(c, unicode);
      }
    }
  }
  const codeLengths = Array.from(codeLengthsSet).sort((a, b) => b - a);
  if (codeLengths.length === 0) codeLengths.push(1);
  return { codeLengths, map };
}
function maybeDecompressStream(dictText, rawStream) {
  if (/\/FlateDecode\b/.test(dictText)) {
    try {
      return zlib2.inflateSync(rawStream);
    } catch {
      try {
        return zlib2.inflateRawSync(rawStream);
      } catch {
        return rawStream;
      }
    }
  }
  return rawStream;
}
function parsePdfObjects(pdfBytes) {
  const objects = /* @__PURE__ */ new Map();
  const rawBuf = Buffer.from(pdfBytes.buffer, pdfBytes.byteOffset, pdfBytes.byteLength);
  const latin1 = rawBuf.toString("latin1");
  const objHeaderRe = /(?:^|[\r\n])\s*(\d+)\s+\d+\s+obj\b/g;
  let match;
  while ((match = objHeaderRe.exec(latin1)) !== null) {
    const id = Number.parseInt(match[1], 10);
    const bodyStart = match.index + match[0].length;
    const endObjIdx = latin1.indexOf("endobj", bodyStart);
    if (endObjIdx < 0) continue;
    const streamKwIdx = latin1.indexOf("stream", bodyStart);
    if (streamKwIdx >= 0 && streamKwIdx < endObjIdx) {
      const dictText = latin1.slice(bodyStart, streamKwIdx);
      let dataStart = streamKwIdx + 6;
      if (latin1[dataStart] === "\r" && latin1[dataStart + 1] === "\n") dataStart += 2;
      else if (latin1[dataStart] === "\n" || latin1[dataStart] === "\r") dataStart += 1;
      const lengthMatch = /\/Length\s+(\d+)\b/.exec(dictText);
      let streamEnd = -1;
      if (lengthMatch) {
        const declaredLen = Number.parseInt(lengthMatch[1], 10);
        if (Number.isFinite(declaredLen) && declaredLen >= 0 && dataStart + declaredLen <= rawBuf.length) {
          streamEnd = dataStart + declaredLen;
        }
      }
      if (streamEnd < 0) {
        const esIdx = latin1.indexOf("endstream", dataStart);
        if (esIdx >= 0 && esIdx <= endObjIdx) {
          streamEnd = esIdx;
          while (streamEnd > dataStart && (rawBuf[streamEnd - 1] === 10 || rawBuf[streamEnd - 1] === 13)) {
            streamEnd -= 1;
          }
        }
      }
      const streamData = streamEnd >= dataStart ? maybeDecompressStream(dictText, rawBuf.subarray(dataStart, streamEnd)) : void 0;
      objects.set(id, { id, dictText, streamData });
    } else {
      const dictText = latin1.slice(bodyStart, endObjIdx);
      objects.set(id, { id, dictText });
    }
  }
  return objects;
}
function extractBalancedDict(text, keyPattern) {
  const m = keyPattern.exec(text);
  if (!m) return null;
  const start = text.indexOf("<<", m.index + m[0].length);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    if (text[i] === "<" && text[i + 1] === "<") {
      depth += 1;
      i += 1;
    } else if (text[i] === ">" && text[i + 1] === ">") {
      depth -= 1;
      i += 1;
      if (depth === 0) {
        return text.slice(start + 2, i - 1);
      }
    }
  }
  return null;
}
function collectFontCMapsFromResources(resourcesText, objects, cmapCache) {
  const out = /* @__PURE__ */ new Map();
  let resBody = resourcesText;
  const resRef = /^\s*(\d+)\s+\d+\s+R/.exec(resBody);
  if (resRef) {
    const resObj = objects.get(Number.parseInt(resRef[1], 10));
    if (resObj) resBody = resObj.dictText;
  }
  let fontDictText = extractBalancedDict(resBody, /\/Font\b/);
  if (!fontDictText) {
    const fontRefMatch = /\/Font\s+(\d+)\s+\d+\s+R/.exec(resBody);
    if (fontRefMatch) {
      fontDictText = objects.get(Number.parseInt(fontRefMatch[1], 10))?.dictText ?? null;
    }
  }
  if (!fontDictText) return out;
  const fontEntries = fontDictText.matchAll(/\/([A-Za-z0-9._+-]+)\s+(\d+)\s+\d+\s+R/g);
  for (const entry of fontEntries) {
    const fontName = entry[1];
    const fontObjId = Number.parseInt(entry[2], 10);
    const fontObj = objects.get(fontObjId);
    if (!fontObj) continue;
    let toUnicodeRefMatch = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(fontObj.dictText);
    if (!toUnicodeRefMatch) {
      const descMatch = /\/DescendantFonts\s*\[\s*(\d+)\s+\d+\s+R/.exec(fontObj.dictText);
      if (descMatch) {
        const descObj = objects.get(Number.parseInt(descMatch[1], 10));
        if (descObj) {
          toUnicodeRefMatch = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(descObj.dictText);
        }
      }
    }
    if (!toUnicodeRefMatch) continue;
    const cmapId = Number.parseInt(toUnicodeRefMatch[1], 10);
    let parsed = cmapCache.get(cmapId);
    if (!parsed) {
      const cmapObj = objects.get(cmapId);
      if (!cmapObj?.streamData) continue;
      parsed = parseToUnicodeCMapStream(cmapObj.streamData.toString("latin1"));
      cmapCache.set(cmapId, parsed);
    }
    if (parsed.map.size > 0) {
      out.set(fontName, parsed);
    }
  }
  return out;
}
function extractDocumentToUnicodeContext(pdfBytes) {
  const rawBuf = Buffer.from(pdfBytes.buffer, pdfBytes.byteOffset, pdfBytes.byteLength);
  if (!rawBuf.includes("/ToUnicode")) {
    return {
      hasToUnicodeFonts: false,
      pageCount: 0,
      getPageFontCMaps: () => /* @__PURE__ */ new Map(),
      getPageContentStream: () => null
    };
  }
  const objects = parsePdfObjects(pdfBytes);
  const cmapCache = /* @__PURE__ */ new Map();
  const orderedPageIds = [];
  const inheritedResourcesByPageId = /* @__PURE__ */ new Map();
  let rootPagesId = null;
  for (const obj of objects.values()) {
    if (/\/Type\s*\/Catalog\b/.test(obj.dictText)) {
      const pagesMatch = /\/Pages\s+(\d+)\s+\d+\s+R/.exec(obj.dictText);
      if (pagesMatch) {
        rootPagesId = Number.parseInt(pagesMatch[1], 10);
        break;
      }
    }
  }
  const visited = /* @__PURE__ */ new Set();
  const walkPagesTree = (nodeId, inheritedRes) => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    const obj = objects.get(nodeId);
    if (!obj) return;
    const localResDict = extractBalancedDict(obj.dictText, /\/Resources\b/);
    const localResRef = /\/Resources\s+(\d+)\s+\d+\s+R/.exec(obj.dictText);
    const effectiveRes = localResDict ? `<< ${localResDict} >>` : localResRef ? `${localResRef[1]} 0 R` : inheritedRes;
    const kidsMatch = /\/Kids\s*\[([\s\S]*?)\]/.exec(obj.dictText);
    if (kidsMatch && !/\/Type\s*\/Page\b(?!s)/.test(obj.dictText)) {
      const kidRefs = kidsMatch[1].matchAll(/(\d+)\s+\d+\s+R/g);
      for (const k of kidRefs) {
        walkPagesTree(Number.parseInt(k[1], 10), effectiveRes);
      }
      return;
    }
    if (/\/Type\s*\/Page\b(?!s)/.test(obj.dictText)) {
      orderedPageIds.push(nodeId);
      inheritedResourcesByPageId.set(nodeId, effectiveRes);
    }
  };
  if (rootPagesId !== null) {
    walkPagesTree(rootPagesId, "");
  }
  if (orderedPageIds.length === 0) {
    for (const obj of objects.values()) {
      if (/\/Type\s*\/Page\b(?!s)/.test(obj.dictText)) {
        orderedPageIds.push(obj.id);
        const res = extractBalancedDict(obj.dictText, /\/Resources\b/);
        inheritedResourcesByPageId.set(obj.id, res ? `<< ${res} >>` : "");
      }
    }
  }
  const pageFontMaps = /* @__PURE__ */ new Map();
  let hasAnyToUnicode = false;
  for (let idx = 0; idx < orderedPageIds.length; idx++) {
    const pId = orderedPageIds[idx];
    const resStr = inheritedResourcesByPageId.get(pId) || "";
    const fontMap = collectFontCMapsFromResources(resStr, objects, cmapCache);
    if (fontMap.size > 0) {
      hasAnyToUnicode = true;
      pageFontMaps.set(idx + 1, fontMap);
    }
  }
  return {
    hasToUnicodeFonts: hasAnyToUnicode,
    pageCount: orderedPageIds.length,
    getPageFontCMaps: (pageNumber) => pageFontMaps.get(pageNumber) ?? /* @__PURE__ */ new Map(),
    getPageContentStream: (pageNumber) => {
      const pId = orderedPageIds[pageNumber - 1];
      if (!pId) return null;
      const pObj = objects.get(pId);
      if (!pObj) return null;
      const arrMatch = /\/Contents\s*\[([\s\S]*?)\]/.exec(pObj.dictText);
      if (arrMatch) {
        const chunks = [];
        for (const ref of arrMatch[1].matchAll(/(\d+)\s+\d+\s+R/g)) {
          const cObj = objects.get(Number.parseInt(ref[1], 10));
          if (cObj?.streamData) chunks.push(cObj.streamData, Buffer.from(" ", "latin1"));
        }
        return chunks.length ? Buffer.concat(chunks) : null;
      }
      const singleMatch = /\/Contents\s+(\d+)\s+\d+\s+R/.exec(pObj.dictText);
      if (singleMatch) {
        const cObj = objects.get(Number.parseInt(singleMatch[1], 10));
        return cObj?.streamData ?? null;
      }
      return null;
    }
  };
}
function decodeHexBytes(hex) {
  const clean = hex.replace(/\s+/g, "");
  const even = clean.length % 2 === 0 ? clean : `${clean}0`;
  const out = new Uint8Array(even.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(even.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}
function tokenizeContentStream(buf) {
  const s = buf.toString("latin1");
  const tokens = [];
  const arrayStack = [];
  let i = 0;
  const pushToken = (tok) => {
    if (arrayStack.length > 0) arrayStack[arrayStack.length - 1].push(tok);
    else tokens.push(tok);
  };
  while (i < s.length) {
    const ch = s[i];
    if (ch === "%") {
      while (i < s.length && s[i] !== "\n" && s[i] !== "\r") i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(") {
      i++;
      let depth = 1;
      const bytes = [];
      while (i < s.length && depth > 0) {
        const c = s[i];
        if (c === "\\") {
          i++;
          if (i >= s.length) break;
          const esc = s[i];
          if (esc === "n") bytes.push(10);
          else if (esc === "r") bytes.push(13);
          else if (esc === "t") bytes.push(9);
          else if (esc === "b") bytes.push(8);
          else if (esc === "f") bytes.push(12);
          else if (esc === "\r") {
            if (s[i + 1] === "\n") i++;
          } else if (esc === "\n") {
          } else if (esc >= "0" && esc <= "7") {
            let oct = esc;
            if (i + 1 < s.length && s[i + 1] >= "0" && s[i + 1] <= "7") oct += s[++i];
            if (i + 1 < s.length && s[i + 1] >= "0" && s[i + 1] <= "7") oct += s[++i];
            bytes.push(Number.parseInt(oct, 8) & 255);
          } else {
            bytes.push(esc.charCodeAt(0) & 255);
          }
          i++;
          continue;
        }
        if (c === "(") {
          depth++;
          bytes.push(c.charCodeAt(0));
          i++;
          continue;
        }
        if (c === ")") {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
          bytes.push(c.charCodeAt(0));
          i++;
          continue;
        }
        bytes.push(c.charCodeAt(0) & 255);
        i++;
      }
      pushToken({ kind: "bytes", value: new Uint8Array(bytes) });
      continue;
    }
    if (ch === "<") {
      if (s[i + 1] === "<") {
        let d = 1;
        i += 2;
        while (i < s.length - 1 && d > 0) {
          if (s[i] === "<" && s[i + 1] === "<") {
            d++;
            i += 2;
          } else if (s[i] === ">" && s[i + 1] === ">") {
            d--;
            i += 2;
          } else {
            i++;
          }
        }
        continue;
      }
      const closeIdx = s.indexOf(">", i + 1);
      if (closeIdx < 0) break;
      const hex = s.slice(i + 1, closeIdx);
      pushToken({ kind: "bytes", value: decodeHexBytes(hex) });
      i = closeIdx + 1;
      continue;
    }
    if (ch === "[") {
      arrayStack.push([]);
      i++;
      continue;
    }
    if (ch === "]") {
      const arr = arrayStack.pop();
      if (arr) pushToken({ kind: "array", value: arr });
      i++;
      continue;
    }
    if (ch === "/") {
      i++;
      const start2 = i;
      while (i < s.length && !/[\s()<>[\]{}/%]/.test(s[i])) i++;
      pushToken({ kind: "name", value: s.slice(start2, i) });
      continue;
    }
    const start = i;
    while (i < s.length && !/[\s()<>[\]{}/%]/.test(s[i])) i++;
    const word = s.slice(start, i);
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      pushToken({ kind: "num", value: Number(word) });
    } else if (word) {
      pushToken({ kind: "op", value: word });
    }
  }
  return tokens;
}
function decodeBytesWithCMap(bytes, cmap) {
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    let matched = false;
    for (const byteLen of cmap.codeLengths) {
      if (i + byteLen > bytes.length) continue;
      let code = 0;
      for (let k = 0; k < byteLen; k++) {
        code = code << 8 | bytes[i + k];
      }
      const mapped = cmap.map.get(code);
      if (mapped !== void 0) {
        out += mapped;
        i += byteLen;
        matched = true;
        break;
      }
    }
    if (!matched) {
      const b = bytes[i];
      if (b >= 32 && b <= 126) {
        out += String.fromCharCode(b);
      }
      i += 1;
    }
  }
  return out;
}
function mulMatrix(a, b) {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5]
  ];
}
function recoverToUnicodeSpansForPage(params) {
  const { ctx, pageNumber, existingItems } = params;
  if (!ctx.hasToUnicodeFonts) return [];
  const fontCMaps = ctx.getPageFontCMaps(pageNumber);
  if (fontCMaps.size === 0) return [];
  const contentBuf = ctx.getPageContentStream(pageNumber);
  if (!contentBuf || contentBuf.length === 0) return [];
  const tokens = tokenizeContentStream(contentBuf);
  const stack = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  let inText = false;
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  let leading = 0;
  let currentFont = "";
  let currentFontSize = 12;
  const operands = [];
  const recovered = [];
  const alreadyExtractedAtY = (y, decodedText) => {
    const cleanDecoded = decodedText.replace(/\s+/g, "").trim();
    if (!cleanDecoded) return true;
    const lineTexts = [];
    for (const it of existingItems) {
      if (typeof it.str !== "string" || !it.str.trim()) continue;
      const iy = Number(it.transform?.[5] ?? 0);
      if (Math.abs(iy - y) <= Math.max(currentFontSize * 0.5, 4)) {
        lineTexts.push(it.str);
      }
    }
    if (lineTexts.length === 0) return false;
    const joined = lineTexts.join("").replace(/\s+/g, "");
    return joined.includes(cleanDecoded);
  };
  const emitTextShow = (parts) => {
    const cmap = fontCMaps.get(currentFont);
    if (!cmap) return;
    const decoded = parts.map((b) => decodeBytesWithCMap(b, cmap)).join("").trim();
    if (!decoded) return;
    const combined = mulMatrix(tm, ctm);
    const x = combined[4];
    const y = combined[5];
    const effSize = Math.max(4, Math.hypot(combined[0], combined[1]) * Math.abs(currentFontSize)) || 12;
    if (alreadyExtractedAtY(y, decoded)) return;
    const estWidth = Math.max(effSize * 0.5, decoded.length * effSize * 0.48);
    recovered.push({
      str: decoded,
      transform: [effSize, 0, 0, effSize, x, y],
      width: estWidth,
      fontName: currentFont
    });
    tm = mulMatrix([1, 0, 0, 1, estWidth / Math.max(1, ctm[0]), 0], tm);
  };
  for (const tok of tokens) {
    if (tok.kind !== "op") {
      operands.push(tok);
      continue;
    }
    const op = tok.value;
    if (op === "q") {
      stack.push([...ctm]);
    } else if (op === "Q") {
      ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    } else if (op === "cm" && operands.length >= 6) {
      const m = operands.slice(-6).map((o) => o.kind === "num" ? o.value : 0);
      ctm = mulMatrix(m, ctm);
    } else if (op === "BT") {
      inText = true;
      tm = [1, 0, 0, 1, 0, 0];
      tlm = [1, 0, 0, 1, 0, 0];
    } else if (op === "ET") {
      inText = false;
    } else if (inText && op === "Tf" && operands.length >= 2) {
      const fontTok = operands[operands.length - 2];
      const sizeTok = operands[operands.length - 1];
      if (fontTok.kind === "name") currentFont = fontTok.value;
      if (sizeTok.kind === "num") currentFontSize = sizeTok.value || 12;
    } else if (inText && op === "Tm" && operands.length >= 6) {
      const m = operands.slice(-6).map((o) => o.kind === "num" ? o.value : 0);
      tm = [...m];
      tlm = [...m];
    } else if (inText && (op === "Td" || op === "TD") && operands.length >= 2) {
      const tx = operands[operands.length - 2].kind === "num" ? operands[operands.length - 2].value : 0;
      const ty = operands[operands.length - 1].kind === "num" ? operands[operands.length - 1].value : 0;
      if (op === "TD") leading = -ty;
      tlm = mulMatrix([1, 0, 0, 1, tx, ty], tlm);
      tm = [...tlm];
    } else if (inText && op === "TL" && operands.length >= 1) {
      const tlTok = operands[operands.length - 1];
      if (tlTok.kind === "num") leading = tlTok.value;
    } else if (inText && op === "T*") {
      tlm = mulMatrix([1, 0, 0, 1, 0, -leading], tlm);
      tm = [...tlm];
    } else if (inText && op === "Tj" && operands.length >= 1) {
      const arg = operands[operands.length - 1];
      if (arg.kind === "bytes") emitTextShow([arg.value]);
    } else if (inText && op === "TJ" && operands.length >= 1) {
      const arg = operands[operands.length - 1];
      if (arg.kind === "array") {
        const parts = [];
        for (const el of arg.value) {
          if (el.kind === "bytes") parts.push(el.value);
        }
        if (parts.length > 0) emitTextShow(parts);
      }
    } else if (inText && op === "'" && operands.length >= 1) {
      tlm = mulMatrix([1, 0, 0, 1, 0, -leading], tlm);
      tm = [...tlm];
      const arg = operands[operands.length - 1];
      if (arg.kind === "bytes") emitTextShow([arg.value]);
    } else if (inText && op === '"' && operands.length >= 3) {
      tlm = mulMatrix([1, 0, 0, 1, 0, -leading], tlm);
      tm = [...tlm];
      const arg = operands[operands.length - 1];
      if (arg.kind === "bytes") emitTextShow([arg.value]);
    }
    operands.length = 0;
  }
  return recovered;
}

// src/lib/pdf-engine/pythonWorkerClient.ts
import { execFile as execFile2 } from "node:child_process";
import crypto6 from "node:crypto";
import fs3 from "node:fs";
import os2 from "node:os";
import path3 from "node:path";
import { promisify as promisify2 } from "node:util";
var execFileAsync2 = promisify2(execFile2);
var WORKER_SCRIPT_PATH = path3.resolve(process.cwd(), "services/pdf-worker/extract_pdf.py");
var cachedHealth = null;
async function probePythonPdfWorker(forceRefresh = false) {
  if (cachedHealth && !forceRefresh && Date.now() - cachedHealth.checkedAt < 3e5) {
    return cachedHealth;
  }
  if (!fs3.existsSync(WORKER_SCRIPT_PATH)) {
    cachedHealth = {
      available: false,
      pymupdf: false,
      pillow: false,
      ocrEngines: [],
      checkedAt: Date.now(),
      reason: "Worker script not found."
    };
    return cachedHealth;
  }
  try {
    const { stdout } = await execFileAsync2(
      process.env.PDF_PYTHON_BIN || "python3",
      [WORKER_SCRIPT_PATH, "--healthcheck"],
      { timeout: 3e3 }
    );
    const parsed = JSON.parse(stdout.trim());
    cachedHealth = {
      available: Boolean(parsed.available),
      pymupdf: Boolean(parsed.pymupdf),
      pillow: Boolean(parsed.pillow),
      ocrEngines: Array.isArray(parsed.ocrEngines) ? parsed.ocrEngines : [],
      pythonVersion: parsed.pythonVersion,
      checkedAt: Date.now(),
      reason: parsed.available ? void 0 : "PyMuPDF (fitz) is not installed in Python environment."
    };
  } catch (err) {
    cachedHealth = {
      available: false,
      pymupdf: false,
      pillow: false,
      ocrEngines: [],
      checkedAt: Date.now(),
      reason: err instanceof Error ? err.message : String(err)
    };
  }
  return cachedHealth;
}
async function tryRunPythonPdfWorker(params) {
  const health = await probePythonPdfWorker();
  if (!health.available) {
    return {
      bundle: null,
      health,
      fallbackReason: health.reason || "Python PyMuPDF worker unavailable; using Node fallback."
    };
  }
  const tmpBase = path3.join(os2.tmpdir(), "shaverse-python-worker");
  sanitizeLocalTempDir(tmpBase);
  const runId = crypto6.randomUUID();
  const inPdfPath = resolveSafeCachePath(tmpBase, `${runId}.pdf`);
  const outJsonPath = resolveSafeCachePath(tmpBase, `${runId}.json`);
  try {
    fs3.writeFileSync(inPdfPath, params.pdfBytes, { mode: 384 });
    const args = [
      WORKER_SCRIPT_PATH,
      "--input",
      inPdfPath,
      "--output",
      outJsonPath,
      "--book-id",
      params.bookId,
      "--document-version-id",
      params.documentVersionId,
      "--version",
      String(params.version),
      "--lang",
      params.ocrLanguage || "auto",
      "--dpi",
      "220"
    ];
    if (params.title) args.push("--title", params.title);
    if (params.author) args.push("--author", params.author);
    if (params.enableOcr !== false) args.push("--enable-ocr");
    await execFileAsync2(process.env.PDF_PYTHON_BIN || "python3", args, {
      timeout: params.timeoutMs ?? 12e4,
      maxBuffer: 4 * 1024 * 1024
    });
    if (!fs3.existsSync(outJsonPath)) {
      return { bundle: null, health, fallbackReason: "Python worker produced no output file." };
    }
    const rawJson = fs3.readFileSync(outJsonPath, "utf8");
    const parsed = JSON.parse(rawJson);
    const validation = validateSemanticDocument(parsed);
    if (!validation.valid) {
      return {
        bundle: null,
        health,
        fallbackReason: `Python worker output failed Zod validation: ${validation.errors[0]}`
      };
    }
    return { bundle: parsed, health };
  } catch (err) {
    return {
      bundle: null,
      health,
      fallbackReason: err instanceof Error ? err.message : String(err)
    };
  } finally {
    try {
      if (fs3.existsSync(inPdfPath)) fs3.unlinkSync(inPdfPath);
      if (fs3.existsSync(outJsonPath)) fs3.unlinkSync(outJsonPath);
    } catch {
    }
  }
}

// src/lib/pdf-engine/workerPipeline.ts
function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}
function isContinuationCandidate(prev, next) {
  if (prev.subtype && prev.subtype !== "body") return false;
  if (next.subtype && next.subtype !== "body") return false;
  const a = prev.text.trimEnd();
  const b = next.text.trimStart();
  if (!a || !b) return false;
  if (/[.!?।"”’)\]]$/.test(a)) return false;
  if (a.endsWith("-") && a.length >= 3) return true;
  return /^[\u0900-\u097Fa-z]/.test(b);
}
async function runPdfToFlowingTextPipeline(options) {
  const startedAt = Date.now();
  const {
    bookId,
    documentVersionId,
    version,
    pdfBytes,
    title: providedTitle,
    author: providedAuthor,
    ocrLanguage,
    ocrProvider,
    chunkSize = 20,
    maxPages,
    signal,
    enableOcr = true,
    usePythonWorker = process.env.PDF_PYTHON_WORKER === "true",
    onProgress,
    onCheckpoint
  } = options;
  assertNotCancelled(signal);
  const sourceHash = options.sourceHash || sha256Hex(pdfBytes);
  const warnings = [];
  if (detectPdfEncryptionMarker(pdfBytes)) {
    warnings.push("PDF contains an /Encrypt dictionary.");
  }
  onProgress?.({ stage: "validating_pdf", processedPages: 0, totalPages: 1, progress: 0.02 });
  onProgress?.({ stage: "analyzing", processedPages: 0, totalPages: 1, progress: 0.04 });
  if (usePythonWorker) {
    const pyRes = await tryRunPythonPdfWorker({
      bookId,
      documentVersionId,
      version,
      pdfBytes,
      title: providedTitle,
      author: providedAuthor,
      ocrLanguage,
      enableOcr
    });
    if (pyRes.bundle) {
      onProgress?.({
        stage: "completed",
        processedPages: pyRes.bundle.manifest.totalPages,
        totalPages: pyRes.bundle.manifest.totalPages,
        progress: 1
      });
      return pyRes.bundle;
    }
    if (pyRes.fallbackReason) {
      warnings.push(`Python worker unavailable (${pyRes.fallbackReason}); executed Node extraction pipeline.`);
    }
  }
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const cMapDir = path4.resolve(process.cwd(), "node_modules/pdfjs-dist/cmaps");
  const stdFontDir = path4.resolve(process.cwd(), "node_modules/pdfjs-dist/standard_fonts");
  let pdf;
  try {
    const task = pdfjs.getDocument({
      data: new Uint8Array(pdfBytes),
      disableWorker: true,
      cMapUrl: pathToFileURL(cMapDir + path4.sep).href,
      cMapPacked: true,
      standardFontDataUrl: pathToFileURL(stdFontDir + path4.sep).href,
      useSystemFonts: true,
      verbosity: 0
    });
    pdf = await task.promise;
  } catch (err) {
    const name = err?.name || "";
    const msg = err instanceof Error ? err.message : String(err);
    if (name === "PasswordException" || /password/i.test(msg)) {
      throw new PdfValidationError(
        "This PDF is password-protected or encrypted and cannot be converted automatically.",
        422,
        "PDF_PASSWORD_PROTECTED"
      );
    }
    throw new PdfValidationError(
      `PDF file appears malformed or unreadable (${msg.slice(0, 120)}).`,
      422,
      "PDF_CORRUPT"
    );
  }
  const totalPages = Math.max(1, pdf.numPages || 1);
  assertSafePdfPageCount(totalPages, maxPages);
  assertNotCancelled(signal);
  let docMetaTitle = providedTitle || "";
  let docMetaAuthor = providedAuthor || "";
  let docLanguage = "";
  try {
    const meta = await pdf.getMetadata();
    const info = meta?.info;
    if (!docMetaTitle && typeof info?.Title === "string" && info.Title.trim()) {
      docMetaTitle = info.Title.trim();
    }
    if (!docMetaAuthor && typeof info?.Author === "string" && info.Author.trim()) {
      docMetaAuthor = info.Author.trim();
    }
    if (typeof info?.Language === "string" && info.Language.trim()) {
      docLanguage = info.Language.trim().split(/[-_]/)[0].toLowerCase();
    }
  } catch {
  }
  const outlineTargets = [];
  const outlineTitleByPage = /* @__PURE__ */ new Map();
  try {
    const outline = await pdf.getOutline();
    if (outline && Array.isArray(outline)) {
      const walk = async (items, depth) => {
        for (const item of items) {
          let pageNum = 1;
          try {
            if (typeof item.dest === "string") {
              const dest = await pdf.getDestination(item.dest);
              if (dest?.[0]) pageNum = await pdf.getPageIndex(dest[0]) + 1;
            } else if (Array.isArray(item.dest) && item.dest[0]) {
              pageNum = await pdf.getPageIndex(item.dest[0]) + 1;
            }
          } catch {
          }
          if (item.title?.trim()) {
            const cleanTitle = normalizeReaderText(item.title.trim());
            const pClamped = Math.max(1, Math.min(totalPages, pageNum));
            outlineTargets.push({
              title: cleanTitle,
              page: pClamped,
              level: depth >= 2 ? 2 : depth
            });
            if (!outlineTitleByPage.has(pClamped)) {
              outlineTitleByPage.set(pClamped, cleanTitle);
            }
          }
          if (item.items?.length) {
            await walk(item.items, depth + 1);
          }
        }
      };
      await walk(outline, 0);
    }
  } catch {
  }
  const toUnicodeCtx = extractDocumentToUnicodeContext(pdfBytes);
  const pageClassifications = [];
  const rawPageData = [];
  onProgress?.({ stage: "extracting", processedPages: 0, totalPages, progress: 0.1 });
  for (let chunkStart = 1; chunkStart <= totalPages; chunkStart += chunkSize) {
    assertNotCancelled(signal);
    const chunkEnd = Math.min(totalPages, chunkStart + chunkSize - 1);
    for (let p = chunkStart; p <= chunkEnd; p++) {
      assertNotCancelled(signal);
      const page = await pdf.getPage(p);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const textContent = await page.getTextContent({ includeMarkedContent: true });
        const styles = textContent.styles || {};
        const pdfjsItems = [];
        const textSpans = [];
        for (const item of textContent.items) {
          if (!("str" in item) || !item.str) continue;
          const t = item.transform;
          const fontName = String(item.fontName || "");
          const fontFamily = styles[fontName]?.fontFamily || fontName;
          const combinedFont = `${fontName} ${fontFamily}`;
          const text = String(item.str);
          pdfjsItems.push({
            str: text,
            transform: t,
            width: Math.max(0, item.width || 0),
            fontName: combinedFont
          });
          textSpans.push({
            str: text,
            x: Number(t[4]) || 0,
            y: Number(t[5]) || 0,
            width: Math.max(0, item.width || 0)
          });
        }
        let imageOpCount = 0;
        let lineRuleCount = 0;
        let hasUnmappedGlyphs = false;
        try {
          const ops = await page.getOperatorList();
          const OPS = pdfjs.OPS;
          for (let i = 0; i < ops.fnArray.length; i++) {
            const fn = ops.fnArray[i];
            if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
              imageOpCount += 1;
            } else if (fn === OPS.constructPath || fn === OPS.rectangle) {
              lineRuleCount += 1;
            } else if (!hasUnmappedGlyphs && (fn === OPS.showText || fn === OPS.showSpacedText || fn === OPS.nextLineShowText || fn === OPS.nextLineSetSpacingShowText)) {
              const glyphs = ops.argsArray?.[i]?.[0];
              if (Array.isArray(glyphs)) {
                for (const g of glyphs) {
                  if (g && typeof g === "object" && g.isInFont === false && !g.isSpace && (g.originalCharCode ?? 0) > 0) {
                    hasUnmappedGlyphs = true;
                    break;
                  }
                }
              }
            }
          }
        } catch {
        }
        if (toUnicodeCtx.hasToUnicodeFonts && (hasUnmappedGlyphs || toUnicodeCtx.getPageFontCMaps(p).size > 0)) {
          const recovered = recoverToUnicodeSpansForPage({
            ctx: toUnicodeCtx,
            pageNumber: p,
            existingItems: pdfjsItems
          });
          for (const rec of recovered) {
            pdfjsItems.push(rec);
            textSpans.push({
              str: rec.str,
              x: Number(rec.transform[4]) || 0,
              y: Number(rec.transform[5]) || 0,
              width: rec.width
            });
          }
        }
        const lines = buildLines(pdfjsItems);
        const orderedPreview = orderColumns(lines, viewport.width);
        const classification = classifyPdfPage({
          pageNumber: p,
          pageWidth: viewport.width,
          pageHeight: viewport.height,
          textSpans,
          rawLines: orderedPreview.map((l) => l.text),
          imageOpCount,
          lineRuleCount
        });
        pageClassifications.push(classification);
        let images = [];
        let rasterMethod;
        let rasterWarning;
        if (classification.needsOcr && enableOcr) {
          const rasterRes = await rasterizePdfPageInNode({
            page,
            OPS: pdfjs.OPS,
            pageNumber: p,
            pageWidth: viewport.width,
            pageHeight: viewport.height,
            pdfBytes,
            dpi: 200,
            forceFullPageRender: imageOpCount === 0
          });
          images = rasterRes.images;
          rasterMethod = rasterRes.method;
          rasterWarning = rasterRes.warning;
        }
        rawPageData.push({
          pageNumber: p,
          pageWidth: viewport.width,
          pageHeight: viewport.height,
          classification,
          lines,
          images,
          rasterMethod,
          rasterWarning
        });
      } finally {
        page.cleanup();
      }
    }
    onProgress?.({
      stage: "extracting",
      processedPages: chunkEnd,
      totalPages,
      progress: 0.1 + 0.45 * (chunkEnd / totalPages)
    });
    onCheckpoint?.({ lastCompletedPage: chunkEnd, totalPages });
    await yieldToEventLoop();
  }
  onProgress?.({ stage: "cleaning", processedPages: 0, totalPages, progress: 0.58 });
  assertNotCancelled(signal);
  const edgeStats = { removedHeaders: 0, removedFooters: 0 };
  const allLineSizes = rawPageData.flatMap((r) => r.lines.map((l) => l.size)).sort((a, b) => a - b);
  const initialBodySize = allLineSizes.length > 0 ? allLineSizes[Math.floor(allLineSizes.length / 2)] : 12;
  const edgeTextCounts = collectEdgePatternCounts(rawPageData, initialBodySize, outlineTitleByPage);
  const groupCtx = {
    bodySize: initialBodySize,
    bodySamples: [],
    dehyphenatedCount: 0
  };
  const blocks = [];
  let seq = 0;
  const nextId = () => `v${version}_b${seq++}`;
  let ocrPages = 0;
  let rasterizedPages = 0;
  let digitalPages = 0;
  let ocrConfidenceSum = 0;
  let ocrBlockCount = 0;
  const lowConfidencePages = /* @__PURE__ */ new Set();
  const needsOcrCount = rawPageData.filter((r) => r.classification.needsOcr).length;
  if (needsOcrCount > 0 && enableOcr) {
    onProgress?.({ stage: "ocr", processedPages: 0, totalPages, progress: 0.65 });
  }
  for (let i = 0; i < rawPageData.length; i++) {
    assertNotCancelled(signal);
    const info = rawPageData[i];
    const cls = info.classification;
    const pageNum = info.pageNumber;
    if (cls.needsOcr && enableOcr) {
      if (info.images.length > 0) {
        const scriptLang = cls.scriptProfile && cls.scriptProfile !== "und" ? cls.scriptProfile : "";
        const metaLang = docLanguage && docLanguage !== "und" ? docLanguage : "";
        const effectiveLang = inferBookOcrLanguage({
          ocrLanguage,
          metadataLanguage: scriptLang || metaLang,
          title: docMetaTitle,
          author: docMetaAuthor,
          sampleTexts: rawPageData.slice(0, 10).map((r) => r.lines.map((l) => l.text).join(" ")).filter(Boolean)
        });
        const ocrRes = await runServerOcrOnImages({
          images: info.images,
          languageHint: effectiveLang,
          provider: ocrProvider
        });
        info.images.length = 0;
        if (ocrRes.warning && !warnings.includes(ocrRes.warning)) {
          warnings.push(ocrRes.warning);
        }
        const usableOcrParagraphs = ocrRes.paragraphs.map((para) => ({ ...para, clean: normalizeReaderText(para.text) })).filter((para) => para.clean && !isGarbageLine(para.clean) && !isBoilerplate(para.clean));
        if (usableOcrParagraphs.length > 0) {
          ocrPages += 1;
          for (const para of usableOcrParagraphs) {
            const isLow = para.confidence < 0.65;
            if (isLow) lowConfidencePages.add(pageNum);
            ocrConfidenceSum += para.confidence;
            ocrBlockCount += 1;
            blocks.push({
              id: nextId(),
              page: pageNum,
              type: "paragraph",
              text: para.clean,
              dir: cls.dir,
              bbox: para.bbox,
              confidence: Number(para.confidence.toFixed(3)),
              lowConfidence: isLow || void 0,
              ocrEngine: ocrRes.ocrEngine,
              sourceType: "ocr"
            });
          }
          info.lines = [];
          continue;
        }
        rasterizedPages += 1;
        lowConfidencePages.add(pageNum);
      } else if (cls.decision === "raster_fallback") {
        if (info.rasterWarning && !warnings.includes(info.rasterWarning)) {
          warnings.push(info.rasterWarning);
        }
        rasterizedPages += 1;
        lowConfidencePages.add(pageNum);
        info.lines = [];
        continue;
      }
    }
    const edgeCleaned = filterRunningEdges(
      info.lines,
      info.pageHeight,
      groupCtx.bodySize,
      edgeTextCounts,
      outlineTitleByPage.get(pageNum),
      edgeStats,
      { precounted: true }
    );
    const cleanedLines = orderColumns(edgeCleaned, info.pageWidth);
    info.lines = [];
    info.images.length = 0;
    if (cleanedLines.length === 0) {
      if (cls.classification === "unreadable") {
        rasterizedPages += 1;
        warnings.push(`Page ${pageNum} contains no extractable text or images.`);
      }
      continue;
    }
    digitalPages += 1;
    const { blocks: pageBlocks } = linesToBlocks(cleanedLines, pageNum, groupCtx, nextId);
    for (const tb of pageBlocks) {
      tb.confidence = cls.confidence;
      tb.ocrEngine = tb.ocrEngine || "pdfjs-layout";
      tb.sourceType = tb.sourceType || "digital";
      blocks.push(tb);
    }
    if ((i + 1) % chunkSize === 0) {
      onProgress?.({
        stage: needsOcrCount > 0 ? "ocr" : "cleaning",
        processedPages: i + 1,
        totalPages,
        progress: 0.65 + 0.2 * ((i + 1) / rawPageData.length)
      });
      await yieldToEventLoop();
    }
  }
  onProgress?.({ stage: "structuring", processedPages: totalPages, totalPages, progress: 0.88 });
  let crossPageDehyphen = 0;
  const mergedBlocks = [];
  for (const b of blocks) {
    const prev = mergedBlocks[mergedBlocks.length - 1];
    if (prev && prev.type === "paragraph" && b.type === "paragraph" && prev.page + 1 === b.page && prev.dir === b.dir && isContinuationCandidate(prev, b)) {
      const a = prev.text.trimEnd();
      const nextText = b.text.trimStart();
      if (a.endsWith("-") && a.length >= 3) {
        const prefixSlice = a.slice(0, -1);
        const lastSpace = prefixSlice.lastIndexOf(" ");
        const firstToken = lastSpace >= 0 ? prefixSlice.slice(lastSpace + 1) : prefixSlice;
        const firstWordB = nextText.split(/\s+/)[0] || "";
        if (shouldKeepHyphenOnJoin(firstToken, firstWordB)) {
          prev.text = `${a}${nextText}`;
        } else {
          prev.text = `${prefixSlice}${nextText}`;
          crossPageDehyphen += 1;
        }
      } else {
        prev.text = `${a} ${nextText}`;
      }
      continue;
    }
    mergedBlocks.push(b);
  }
  if (mergedBlocks.length === 0) {
    mergedBlocks.push({
      id: nextId(),
      page: 1,
      type: "paragraph",
      text: "No readable text could be extracted from this PDF page stream. Switch to Original PDF view to inspect the source pages.",
      dir: "ltr",
      confidence: 0,
      lowConfidence: true,
      ocrEngine: "pdfjs-layout",
      sourceType: "digital"
    });
    warnings.push("No extractable blocks were produced across the document.");
  }
  const rawChapters = [];
  if (outlineTargets.length > 0) {
    for (let oi = 0; oi < outlineTargets.length; oi++) {
      const target = outlineTargets[oi];
      let idx = mergedBlocks.findIndex((b) => b.page >= target.page);
      if (idx < 0) idx = 0;
      const last = rawChapters[rawChapters.length - 1];
      if (!last || last.blockIndex !== idx || last.title !== target.title) {
        rawChapters.push({
          id: `ch_${oi + 1}`,
          title: target.title,
          blockIndex: idx,
          page: target.page,
          level: target.level
        });
      }
    }
  } else {
    mergedBlocks.forEach((b, idx) => {
      if (b.type === "heading" && b.level <= 2) {
        rawChapters.push({
          id: `ch_${rawChapters.length + 1}`,
          title: b.text.slice(0, 80),
          blockIndex: idx,
          page: b.page,
          level: b.level - 1
        });
      }
    });
  }
  const { chapters, manifestChapters } = buildChaptersFromBlocks({
    documentId: documentVersionId,
    versionNumber: version,
    blocks: mergedBlocks,
    rawChapters,
    totalPages
  });
  const pageToBlockMap = {};
  for (const b of mergedBlocks) {
    const key = String(b.page);
    if (!pageToBlockMap[key]) {
      pageToBlockMap[key] = b.id;
    }
  }
  const langCounts = /* @__PURE__ */ new Map();
  let rtlPages = 0;
  for (const pc of pageClassifications) {
    if (pc.scriptProfile !== "und") {
      langCounts.set(pc.scriptProfile, (langCounts.get(pc.scriptProfile) ?? 0) + 1);
    }
    if (pc.dir === "rtl") rtlPages += 1;
  }
  let resolvedLang = docLanguage || ocrLanguage || "en";
  if (!docLanguage && langCounts.size > 0) {
    resolvedLang = Array.from(langCounts.entries()).sort((a, b) => b[1] - a[1])[0][0];
  }
  const docDir = rtlPages > totalPages * 0.4 ? "rtl" : "ltr";
  const sourceType = ocrPages === totalPages ? "scanned" : ocrPages > 0 || rasterizedPages > 0 ? "mixed" : "digital";
  const avgConfidence = ocrBlockCount > 0 ? Number((ocrConfidenceSum / ocrBlockCount).toFixed(3)) : pageClassifications.length > 0 ? Number(
    (pageClassifications.reduce((s, p) => s + p.confidence, 0) / pageClassifications.length).toFixed(3)
  ) : 1;
  const qualityReport = {
    digitalPages,
    ocrPages,
    rasterizedPages,
    removedHeadersCount: edgeStats.removedHeaders,
    removedFootersCount: edgeStats.removedFooters,
    dehyphenatedWordsCount: (groupCtx.dehyphenatedCount ?? 0) + crossPageDehyphen,
    avgConfidence,
    lowConfidencePages: Array.from(lowConfidencePages).sort((a, b) => a - b),
    warnings,
    processingDurationMs: Math.max(1, Date.now() - startedAt),
    pageClassifications: pageClassifications.length <= 200 ? pageClassifications.map(({ dir: _d, needsOcr: _n, ...rest }) => rest) : void 0
  };
  const manifest = {
    documentId: documentVersionId,
    bookId,
    versionNumber: version,
    schemaVersion: SEMANTIC_SCHEMA_VERSION,
    status: "completed",
    primaryLanguage: resolvedLang,
    direction: docDir,
    totalPages,
    totalChapters: chapters.length,
    totalBlocks: mergedBlocks.length,
    qualityReport,
    chapters: manifestChapters,
    pageToBlockMap
  };
  const bundle = {
    manifest,
    chapters,
    allBlocks: mergedBlocks,
    qualityReport,
    pageClassifications: pageClassifications.map(({ dir: _d, needsOcr: _n, ...rest }) => rest),
    sourceHash,
    sourceType,
    ocrUsed: ocrPages > 0,
    title: docMetaTitle || "Untitled Document",
    author: docMetaAuthor || void 0,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  onProgress?.({ stage: "validating", processedPages: totalPages, totalPages, progress: 0.96 });
  const validation = validateSemanticDocument(bundle);
  if (!validation.valid) {
    throw new PdfValidationError(
      `Semantic output validation failed: ${validation.errors.slice(0, 3).join("; ")}`,
      500,
      "SCHEMA_VALIDATION_FAILED"
    );
  }
  onProgress?.({ stage: "completed", processedPages: totalPages, totalPages, progress: 1 });
  return bundle;
}

// src/lib/pdf-engine/jobManager.ts
var NON_RETRYABLE_ERROR_CODES = /* @__PURE__ */ new Set([
  "PDF_EMPTY",
  "PDF_TOO_LARGE",
  "UNSUPPORTED_MIME",
  "INVALID_PDF_HEADER",
  "PDF_PASSWORD_PROTECTED",
  "PDF_CORRUPT",
  "PDF_TOO_MANY_PAGES",
  "SSRF_BLOCKED",
  "INVALID_URL",
  "UNSAFE_URL_SCHEME",
  "UNSAFE_URL_AUTH",
  "JOB_CANCELLED",
  "SCHEMA_VALIDATION_FAILED",
  "MISSING_SOURCE",
  "PATH_TRAVERSAL"
]);
function sleepWithSignal(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new PdfValidationError("PDF processing job was cancelled.", 499, "JOB_CANCELLED"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new PdfValidationError("PDF processing job was cancelled.", 499, "JOB_CANCELLED"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
var PdfEngineManager = class {
  cacheDir;
  maxCachedDocs;
  maxConcurrentJobs;
  defaultMaxRetries;
  defaultMaxPages;
  retryBaseDelayMs;
  allowLoopbackOrigins;
  supabaseUrl;
  supabaseAnonKey;
  supabaseSecretKey;
  storage;
  pipelineRunner;
  jobs = /* @__PURE__ */ new Map();
  jobControllers = /* @__PURE__ */ new Map();
  docsByBook = /* @__PURE__ */ new Map();
  docsByVersionId = /* @__PURE__ */ new Map();
  inflightKeyToJob = /* @__PURE__ */ new Map();
  jobEmitter = new EventEmitter();
  activeWorkers = 0;
  waitQueue = [];
  constructor(config) {
    this.cacheDir = config?.cacheDir || "/tmp/shaverse-pdf-cache";
    this.maxCachedDocs = config?.maxCachedDocs ?? 24;
    const envConcurrency = Number(process.env.PDF_MAX_CONCURRENT_JOBS || 2);
    this.maxConcurrentJobs = Math.max(
      1,
      Math.min(8, config?.maxConcurrentJobs ?? (Number.isFinite(envConcurrency) ? envConcurrency : 2))
    );
    this.defaultMaxRetries = Math.max(0, Math.min(5, config?.maxRetries ?? 2));
    this.defaultMaxPages = config?.maxPages ?? DEFAULT_MAX_PDF_PAGES;
    this.retryBaseDelayMs = config?.retryBaseDelayMs ?? 350;
    this.allowLoopbackOrigins = config?.allowLoopbackOrigins;
    this.supabaseUrl = (config?.supabaseUrl || "").replace(/\/+$/, "");
    this.supabaseAnonKey = config?.supabaseAnonKey || "";
    this.supabaseSecretKey = config?.supabaseSecretKey || "";
    this.storage = config?.storageService || new PdfStorageService({
      supabaseUrl: this.supabaseUrl,
      supabaseAnonKey: this.supabaseAnonKey,
      supabaseSecretKey: this.supabaseSecretKey
    });
    this.pipelineRunner = config?.pipelineRunner || runPdfToFlowingTextPipeline;
    this.jobEmitter.setMaxListeners(200);
    try {
      sanitizeLocalTempDir(this.cacheDir);
    } catch {
    }
  }
  get hasSupabaseService() {
    return Boolean(this.supabaseUrl && (this.supabaseSecretKey || this.supabaseAnonKey));
  }
  supabaseHeaders(userToken) {
    const key = this.supabaseSecretKey || this.supabaseAnonKey;
    const bearer = this.supabaseSecretKey || userToken || this.supabaseAnonKey;
    return {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: `Bearer ${bearer}`
    };
  }
  emitJobUpdate(job) {
    const snapshot = { ...job };
    this.jobEmitter.emit(`job:${job.jobId}`, snapshot);
  }
  subscribeJobEvents(jobId, listener) {
    const channel = `job:${jobId}`;
    this.jobEmitter.on(channel, listener);
    return () => {
      this.jobEmitter.off(channel, listener);
    };
  }
  async acquireWorkerSlot(signal) {
    assertNotCancelled(signal);
    if (this.activeWorkers < this.maxConcurrentJobs) {
      this.activeWorkers += 1;
      return;
    }
    await new Promise((resolve, reject) => {
      let settled = false;
      const grant = () => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        this.activeWorkers += 1;
        resolve();
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        const idx = this.waitQueue.indexOf(grant);
        if (idx >= 0) this.waitQueue.splice(idx, 1);
        reject(new PdfValidationError("PDF processing job was cancelled while queued.", 499, "JOB_CANCELLED"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waitQueue.push(grant);
    });
  }
  releaseWorkerSlot() {
    this.activeWorkers = Math.max(0, this.activeWorkers - 1);
    const next = this.waitQueue.shift();
    if (next) {
      next();
    }
  }
  persistBundleToDisk(bundle) {
    try {
      sanitizeLocalTempDir(this.cacheDir);
      const filePath = resolveSafeCachePath(
        this.cacheDir,
        `doc_${bundle.manifest.bookId}_v${bundle.manifest.versionNumber}.json`
      );
      const payload = JSON.stringify({
        manifest: bundle.manifest,
        chapters: bundle.chapters,
        qualityReport: bundle.qualityReport,
        sourceHash: bundle.sourceHash,
        sourceType: bundle.sourceType,
        ocrUsed: bundle.ocrUsed,
        title: bundle.title,
        author: bundle.author,
        createdAt: bundle.createdAt
      });
      fs4.writeFileSync(filePath, payload, { mode: 384 });
      const files = fs4.readdirSync(this.cacheDir).filter((f) => f.startsWith("doc_") && f.endsWith(".json")).map((f) => {
        const fp = resolveSafeCachePath(this.cacheDir, f);
        return { fp, mtimeMs: fs4.statSync(fp).mtimeMs };
      }).sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (let i = this.maxCachedDocs; i < files.length; i++) {
        try {
          fs4.unlinkSync(files[i].fp);
        } catch {
        }
      }
    } catch {
    }
  }
  loadLatestBundleFromDisk(bookId) {
    try {
      if (!fs4.existsSync(this.cacheDir)) return null;
      const safePrefix = `doc_${bookId.replace(/[^a-zA-Z0-9._-]/g, "_")}_v`;
      const candidates = fs4.readdirSync(this.cacheDir).filter((f) => f.startsWith(safePrefix) && f.endsWith(".json")).sort((a, b) => {
        const va = Number(/_v(\d+)\.json$/.exec(a)?.[1] || 0);
        const vb = Number(/_v(\d+)\.json$/.exec(b)?.[1] || 0);
        return vb - va;
      });
      if (candidates.length === 0) return null;
      const fp = resolveSafeCachePath(this.cacheDir, candidates[0]);
      const parsed = JSON.parse(fs4.readFileSync(fp, "utf8"));
      if (!parsed?.manifest || !Array.isArray(parsed.chapters)) return null;
      const allBlocks = parsed.chapters.flatMap((c) => c.blocks);
      return {
        manifest: parsed.manifest,
        chapters: parsed.chapters,
        allBlocks,
        qualityReport: parsed.qualityReport,
        pageClassifications: parsed.qualityReport?.pageClassifications ?? [],
        sourceHash: parsed.sourceHash,
        sourceType: parsed.sourceType,
        ocrUsed: parsed.ocrUsed,
        title: parsed.title,
        author: parsed.author,
        createdAt: parsed.createdAt
      };
    } catch {
      return null;
    }
  }
  async persistJobToSupabase(job, userToken) {
    if (!this.hasSupabaseService) return;
    try {
      const payload = {
        id: job.jobId,
        book_id: job.bookId,
        document_version_id: job.documentVersionId,
        requested_by: job.requestedBy ?? null,
        source_url: job.sourceUrl,
        source_hash: job.sourceHash,
        status: job.status,
        stage: job.stage,
        progress: job.progress,
        processed_pages: job.processedPages,
        total_pages: job.totalPages,
        retry_count: job.retryCount,
        max_retries: job.maxRetries,
        last_checkpoint_page: job.lastCheckpointPage,
        storage_artifact_prefix: job.storageArtifactPrefix ?? null,
        ocr_language: job.ocrLanguage ?? null,
        force_reprocess: job.forceReprocess,
        error_code: job.errorCode ?? null,
        error_message: job.errorMessage ?? null,
        cancelled_at: job.cancelledAt ?? null,
        completed_at: job.completedAt ?? null
      };
      const resp = await fetch(`${this.supabaseUrl}/rest/v1/pdf_processing_jobs`, {
        method: "POST",
        headers: {
          ...this.supabaseHeaders(userToken),
          Prefer: "resolution=merge-duplicates"
        },
        body: JSON.stringify(payload)
      });
      if (!resp.ok && resp.status === 400) {
        const legacyPayload = {
          id: job.jobId,
          book_id: job.bookId,
          document_version_id: job.documentVersionId,
          requested_by: job.requestedBy ?? null,
          source_url: job.sourceUrl,
          source_hash: job.sourceHash,
          status: job.status,
          stage: job.stage === "uploading" || job.stage === "validating_pdf" ? "analyzing" : job.stage === "cancelled" ? "failed" : job.stage,
          progress: job.progress,
          processed_pages: job.processedPages,
          total_pages: job.totalPages,
          ocr_language: job.ocrLanguage ?? null,
          force_reprocess: job.forceReprocess,
          error_message: job.errorMessage ?? null,
          completed_at: job.completedAt ?? null
        };
        await fetch(`${this.supabaseUrl}/rest/v1/pdf_processing_jobs`, {
          method: "POST",
          headers: {
            ...this.supabaseHeaders(userToken),
            Prefer: "resolution=merge-duplicates"
          },
          body: JSON.stringify(legacyPayload)
        });
      }
    } catch {
    }
  }
  async persistStorageArtifacts(bundle, userToken) {
    if (!this.storage.isConfigured) {
      return { artifactPrefix: null, manifestStoragePath: null };
    }
    const m = bundle.manifest;
    const prefix = this.storage.buildArtifactPrefix(m.bookId, m.versionNumber);
    const manifestPath = await this.storage.uploadJsonArtifact(
      `${prefix}/manifest.json`,
      {
        manifest: m,
        qualityReport: bundle.qualityReport,
        sourceHash: bundle.sourceHash,
        sourceType: bundle.sourceType,
        ocrUsed: bundle.ocrUsed,
        title: bundle.title,
        author: bundle.author,
        createdAt: bundle.createdAt
      },
      userToken
    );
    await Promise.all(
      bundle.chapters.map(
        (ch) => this.storage.uploadJsonArtifact(
          `${prefix}/chapters/${ch.chapterId}.json`,
          {
            documentId: ch.documentId,
            versionNumber: ch.versionNumber,
            chapterId: ch.chapterId,
            chapterOrder: ch.chapterOrder,
            title: ch.title,
            level: ch.level,
            startPage: ch.startPage,
            endPage: ch.endPage,
            blocks: ch.blocks
          },
          userToken
        )
      )
    );
    return {
      artifactPrefix: prefix,
      manifestStoragePath: manifestPath
    };
  }
  /**
   * Two-phase atomic persistence:
   * 1) Inserts document version in 'processing' / is_active=false.
   * 2) Writes all chapters & extraction report.
   * 3) Atomically promotes version via RPC (or verified PATCH) ONLY after all chapters succeed.
   *    If any step fails, existing active valid version remains untouched.
   */
  async persistBundleToSupabase(bundle, sourceUrl, artifactMeta, userId, userToken) {
    if (!this.hasSupabaseService) return;
    const m = bundle.manifest;
    const sourceRef = this.storage.parseStorageObjectRef(sourceUrl);
    const sourceStoragePath = sourceRef && sourceRef.bucket === ORIGINAL_BOOKS_BUCKET ? sourceRef.objectPath : null;
    const stagedPayload = {
      id: m.documentId,
      book_id: m.bookId,
      version: m.versionNumber,
      schema_version: m.schemaVersion,
      source_url: sourceUrl.slice(0, 1024),
      source_hash: bundle.sourceHash,
      source_type: bundle.sourceType,
      language: m.primaryLanguage,
      dir: m.direction,
      total_pages: m.totalPages,
      total_blocks: m.totalBlocks,
      chapter_count: bundle.chapters.length,
      ocr_used: bundle.ocrUsed,
      is_active: false,
      status: "processing",
      manifest_json: m,
      source_storage_path: sourceStoragePath,
      artifact_prefix: artifactMeta.artifactPrefix,
      manifest_storage_path: artifactMeta.manifestStoragePath,
      created_by: userId ?? null
    };
    let verResp = await fetch(`${this.supabaseUrl}/rest/v1/pdf_document_versions`, {
      method: "POST",
      headers: {
        ...this.supabaseHeaders(userToken),
        Prefer: "resolution=merge-duplicates"
      },
      body: JSON.stringify(stagedPayload)
    });
    if (!verResp.ok && verResp.status === 400) {
      const {
        source_storage_path: _ssp,
        artifact_prefix: _ap,
        manifest_storage_path: _msp,
        ...legacyPayload
      } = stagedPayload;
      verResp = await fetch(`${this.supabaseUrl}/rest/v1/pdf_document_versions`, {
        method: "POST",
        headers: {
          ...this.supabaseHeaders(userToken),
          Prefer: "resolution=merge-duplicates"
        },
        body: JSON.stringify(legacyPayload)
      });
    }
    if (!verResp.ok) {
      return;
    }
    for (let i = 0; i < bundle.chapters.length; i += 25) {
      const chunk = bundle.chapters.slice(i, i + 25).map((ch) => ({
        document_version_id: m.documentId,
        book_id: m.bookId,
        chapter_id: ch.chapterId,
        chapter_index: ch.chapterOrder,
        title: ch.title,
        level: ch.level,
        start_page: ch.startPage,
        end_page: ch.endPage,
        block_count: ch.blocks.length,
        char_count: ch.charCount,
        blocks_json: ch.blocks,
        search_text: ch.searchText
      }));
      const chResp = await fetch(`${this.supabaseUrl}/rest/v1/pdf_document_chapters`, {
        method: "POST",
        headers: {
          ...this.supabaseHeaders(userToken),
          Prefer: "resolution=merge-duplicates"
        },
        body: JSON.stringify(chunk)
      });
      if (!chResp.ok) {
        await fetch(
          `${this.supabaseUrl}/rest/v1/pdf_document_versions?id=eq.${encodeURIComponent(m.documentId)}`,
          {
            method: "PATCH",
            headers: this.supabaseHeaders(userToken),
            body: JSON.stringify({ status: "failed", is_active: false, error_message: "Chapter persistence failed." })
          }
        );
        return;
      }
    }
    const q = bundle.qualityReport;
    await fetch(`${this.supabaseUrl}/rest/v1/pdf_extraction_reports`, {
      method: "POST",
      headers: this.supabaseHeaders(userToken),
      body: JSON.stringify({
        document_version_id: m.documentId,
        book_id: m.bookId,
        total_pages: m.totalPages,
        digital_pages: q.digitalPages,
        scanned_pages: q.ocrPages,
        mixed_pages: bundle.pageClassifications.filter((p) => p.classification === "mixed").length,
        unreadable_pages: bundle.pageClassifications.filter((p) => p.classification === "unreadable").length,
        header_removed_count: q.removedHeadersCount,
        footer_removed_count: q.removedFootersCount,
        dehyphenated_count: q.dehyphenatedWordsCount,
        low_confidence_blocks: q.lowConfidencePages.length,
        average_ocr_confidence: q.avgConfidence,
        duplicate_ratio: 0,
        processing_ms: q.processingDurationMs ?? 0,
        warnings_json: q.warnings,
        page_classifications_json: q.pageClassifications ?? []
      })
    });
    const rpcResp = await fetch(`${this.supabaseUrl}/rest/v1/rpc/publish_pdf_document_version`, {
      method: "POST",
      headers: this.supabaseHeaders(userToken),
      body: JSON.stringify({
        p_document_version_id: m.documentId,
        p_book_id: m.bookId
      })
    });
    if (!rpcResp.ok) {
      await fetch(
        `${this.supabaseUrl}/rest/v1/pdf_document_versions?book_id=eq.${encodeURIComponent(m.bookId)}&is_active=eq.true&id=neq.${encodeURIComponent(m.documentId)}`,
        {
          method: "PATCH",
          headers: this.supabaseHeaders(userToken),
          body: JSON.stringify({ is_active: false, status: "superseded" })
        }
      );
      await fetch(
        `${this.supabaseUrl}/rest/v1/pdf_document_versions?id=eq.${encodeURIComponent(m.documentId)}`,
        {
          method: "PATCH",
          headers: this.supabaseHeaders(userToken),
          body: JSON.stringify({ is_active: true, status: "completed" })
        }
      );
    }
  }
  storeBundleInMemory(bundle) {
    const { bookId, documentId } = bundle.manifest;
    const list = this.docsByBook.get(bookId) ?? [];
    const filtered = list.filter((e) => e.bundle.manifest.documentId !== documentId);
    filtered.unshift({ bundle, lastAccessed: Date.now() });
    this.docsByBook.set(bookId, filtered);
    this.docsByVersionId.set(documentId, bundle);
    if (this.docsByBook.size > this.maxCachedDocs) {
      let oldestBook = "";
      let oldestTime = Infinity;
      for (const [bId, entries] of this.docsByBook.entries()) {
        const t = entries[0]?.lastAccessed ?? 0;
        if (t < oldestTime) {
          oldestTime = t;
          oldestBook = bId;
        }
      }
      if (oldestBook && oldestBook !== bookId) {
        const evicted = this.docsByBook.get(oldestBook) ?? [];
        for (const e of evicted) {
          this.docsByVersionId.delete(e.bundle.manifest.documentId);
        }
        this.docsByBook.delete(oldestBook);
      }
    }
  }
  getActiveBundle(documentOrBookId) {
    const byVer = this.docsByVersionId.get(documentOrBookId);
    if (byVer) return byVer;
    const entries = this.docsByBook.get(documentOrBookId);
    if (entries && entries.length > 0) {
      entries[0].lastAccessed = Date.now();
      return entries[0].bundle;
    }
    const fromDisk = this.loadLatestBundleFromDisk(documentOrBookId);
    if (fromDisk) {
      this.storeBundleInMemory(fromDisk);
      return fromDisk;
    }
    return null;
  }
  async fetchActiveManifest(documentOrBookId, userToken) {
    const local = this.getActiveBundle(documentOrBookId);
    if (local) return local.manifest;
    if (this.hasSupabaseService) {
      try {
        const resp = await fetch(
          `${this.supabaseUrl}/rest/v1/pdf_document_versions?book_id=eq.${encodeURIComponent(documentOrBookId)}&is_active=eq.true&limit=1`,
          { headers: this.supabaseHeaders(userToken) }
        );
        if (resp.ok) {
          const rows = await resp.json();
          const row = rows[0];
          if (row?.manifest_json && Object.keys(row.manifest_json).length > 0) {
            return row.manifest_json;
          }
          if (row?.manifest_storage_path) {
            const stored = await this.storage.downloadJsonArtifact(
              row.manifest_storage_path,
              userToken
            );
            if (stored?.manifest) return stored.manifest;
          }
        }
      } catch {
      }
    }
    return null;
  }
  async fetchChapter(documentOrBookId, chapterId, userToken) {
    const local = this.getActiveBundle(documentOrBookId);
    if (local) {
      const ch = local.chapters.find((c) => c.chapterId === chapterId);
      if (ch) {
        const { charCount: _cc, searchText: _st, ...payload } = ch;
        return payload;
      }
    }
    if (this.hasSupabaseService) {
      try {
        const manifest = await this.fetchActiveManifest(documentOrBookId, userToken);
        const versionFilter = manifest?.documentId ? `document_version_id=eq.${encodeURIComponent(manifest.documentId)}` : `book_id=eq.${encodeURIComponent(documentOrBookId)}`;
        const resp = await fetch(
          `${this.supabaseUrl}/rest/v1/pdf_document_chapters?${versionFilter}&chapter_id=eq.${encodeURIComponent(chapterId)}&order=created_at.desc&limit=1`,
          { headers: this.supabaseHeaders(userToken) }
        );
        if (resp.ok) {
          const rows = await resp.json();
          const r = rows[0];
          if (r) {
            return {
              documentId: r.document_version_id,
              versionNumber: manifest?.versionNumber ?? 1,
              chapterId: r.chapter_id,
              chapterOrder: r.chapter_index,
              title: r.title,
              level: r.level,
              startPage: r.start_page,
              endPage: r.end_page,
              blocks: r.blocks_json
            };
          }
        }
        if (manifest && this.storage.isConfigured) {
          const prefix = this.storage.buildArtifactPrefix(manifest.bookId, manifest.versionNumber);
          const storedCh = await this.storage.downloadJsonArtifact(
            `${prefix}/chapters/${chapterId}.json`,
            userToken
          );
          if (storedCh) return storedCh;
        }
      } catch {
      }
    }
    return null;
  }
  async searchDocument(documentOrBookId, query, limit = 60, userToken) {
    const local = this.getActiveBundle(documentOrBookId);
    if (local) {
      return searchSemanticChapters(local.chapters, query, limit);
    }
    if (this.hasSupabaseService) {
      try {
        const manifest = await this.fetchActiveManifest(documentOrBookId, userToken);
        if (!manifest) return [];
        const resp = await fetch(
          `${this.supabaseUrl}/rest/v1/pdf_document_chapters?document_version_id=eq.${encodeURIComponent(manifest.documentId)}&order=chapter_index.asc`,
          { headers: this.supabaseHeaders(userToken) }
        );
        if (resp.ok) {
          const rows = await resp.json();
          const chs = rows.map((r) => ({
            documentId: r.document_version_id,
            versionNumber: manifest.versionNumber,
            chapterId: r.chapter_id,
            chapterOrder: r.chapter_index,
            title: r.title,
            level: r.level,
            startPage: r.start_page,
            endPage: r.end_page,
            blocks: r.blocks_json
          }));
          return searchSemanticChapters(chs, query, limit);
        }
      } catch {
      }
    }
    return [];
  }
  getJob(jobId) {
    return this.jobs.get(jobId) ?? null;
  }
  async fetchJob(jobId, userToken) {
    const local = this.jobs.get(jobId);
    if (local) return local;
    if (!this.hasSupabaseService) return null;
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/rest/v1/pdf_processing_jobs?id=eq.${encodeURIComponent(jobId)}&limit=1`,
        { headers: this.supabaseHeaders(userToken) }
      );
      if (!resp.ok) return null;
      const rows = await resp.json();
      const r = rows[0];
      if (!r) return null;
      return {
        jobId: String(r.id),
        bookId: String(r.book_id),
        documentVersionId: r.document_version_id ? String(r.document_version_id) : null,
        requestedBy: r.requested_by ? String(r.requested_by) : null,
        sourceUrl: String(r.source_url || ""),
        sourceHash: String(r.source_hash || ""),
        status: r.status || "queued",
        stage: r.stage || "queued",
        progress: Number(r.progress || 0),
        processedPages: Number(r.processed_pages || 0),
        totalPages: Number(r.total_pages || 1),
        retryCount: Number(r.retry_count || 0),
        maxRetries: Number(r.max_retries ?? 2),
        lastCheckpointPage: Number(r.last_checkpoint_page || 0),
        storageArtifactPrefix: r.storage_artifact_prefix ? String(r.storage_artifact_prefix) : null,
        ocrLanguage: r.ocr_language ? String(r.ocr_language) : void 0,
        forceReprocess: Boolean(r.force_reprocess),
        errorCode: r.error_code ? String(r.error_code) : void 0,
        errorMessage: r.error_message ? String(r.error_message) : void 0,
        createdAt: String(r.created_at || (/* @__PURE__ */ new Date()).toISOString()),
        updatedAt: String(r.updated_at || (/* @__PURE__ */ new Date()).toISOString()),
        completedAt: r.completed_at ? String(r.completed_at) : void 0,
        cancelledAt: r.cancelled_at ? String(r.cancelled_at) : void 0
      };
    } catch {
      return null;
    }
  }
  getLatestJobForBook(bookId) {
    let latest = null;
    for (const j of this.jobs.values()) {
      if (j.bookId === bookId) {
        if (!latest || j.updatedAt > latest.updatedAt) {
          latest = j;
        }
      }
    }
    return latest;
  }
  async fetchLatestJobForBook(bookId, userToken) {
    const local = this.getLatestJobForBook(bookId);
    if (local) return local;
    if (!this.hasSupabaseService) return null;
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/rest/v1/pdf_processing_jobs?book_id=eq.${encodeURIComponent(bookId)}&order=updated_at.desc&limit=1`,
        { headers: this.supabaseHeaders(userToken) }
      );
      if (!resp.ok) return null;
      const rows = await resp.json();
      const r = rows[0];
      if (!r?.id) return null;
      return this.fetchJob(String(r.id), userToken);
    } catch {
      return null;
    }
  }
  async resolveAuthorizedSourceUrl(params) {
    const ref = this.storage.parseStorageObjectRef(params.sourceUrl);
    if (ref && this.storage.hasServiceSigning) {
      const signed = await this.storage.createSignedUrl({
        bucket: ref.bucket,
        objectPath: ref.objectPath,
        expiresInSeconds: params.expiresInSeconds ?? 900,
        userToken: params.userToken
      });
      if (signed) {
        return { url: signed, signed: true };
      }
    }
    return { url: params.sourceUrl, signed: false };
  }
  async cancelJob(params) {
    const job = this.jobs.get(params.jobId) ?? await this.fetchJob(params.jobId, params.userToken);
    if (!job) return null;
    if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") {
      return job;
    }
    const controller = this.jobControllers.get(job.jobId);
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    job.status = "cancelled";
    job.stage = "cancelled";
    job.cancelledAt = nowIso;
    job.updatedAt = nowIso;
    job.errorCode = "JOB_CANCELLED";
    job.errorMessage = "Processing job cancelled by user.";
    this.jobs.set(job.jobId, job);
    const inflightKey = `${job.bookId}:${job.sourceHash}`;
    if (this.inflightKeyToJob.get(inflightKey) === job.jobId) {
      this.inflightKeyToJob.delete(inflightKey);
    }
    this.emitJobUpdate(job);
    void this.storage.deleteArtifacts(
      [this.storage.buildCheckpointPath(job.bookId, job.jobId)],
      params.userToken
    );
    await this.persistJobToSupabase(job, params.userToken);
    return job;
  }
  async enqueueProcess(params) {
    const {
      bookId,
      sourceUrl = "",
      title,
      author,
      ocrLanguage,
      forceReprocess = false,
      maxRetries = this.defaultMaxRetries,
      maxPages = this.defaultMaxPages,
      userId,
      userToken,
      urlOptions,
      waitForCompletion = false
    } = params;
    let pdfBytes = params.pdfBytes;
    let sourceHash;
    if (pdfBytes) {
      assertValidPdfBuffer(pdfBytes);
      sourceHash = sha256Hex(pdfBytes);
    } else {
      if (!sourceUrl) {
        throw new PdfValidationError("Either sourceUrl or pdfBytes is required.", 400, "MISSING_SOURCE");
      }
      const storageRef = this.storage.parseStorageObjectRef(sourceUrl);
      let fetchTargetUrl = sourceUrl;
      if (storageRef && this.storage.hasServiceSigning) {
        const signed = await this.storage.createSignedUrl({
          bucket: storageRef.bucket,
          objectPath: storageRef.objectPath,
          expiresInSeconds: 300,
          userToken
        });
        if (signed) fetchTargetUrl = signed;
      }
      const fetched = await fetchValidatedPdfBytes(fetchTargetUrl, {
        allowLoopbackOrigins: urlOptions?.allowLoopbackOrigins ?? this.allowLoopbackOrigins
      });
      pdfBytes = fetched.bytes;
      sourceHash = fetched.sourceHash;
    }
    const existingActive = this.getActiveBundle(bookId);
    if (!forceReprocess && existingActive && existingActive.sourceHash === sourceHash && existingActive.manifest.status === "completed") {
      const hitJob = {
        jobId: crypto7.randomUUID(),
        bookId,
        documentVersionId: existingActive.manifest.documentId,
        requestedBy: userId ?? null,
        sourceUrl,
        sourceHash,
        status: "completed",
        stage: "completed",
        progress: 1,
        processedPages: existingActive.manifest.totalPages,
        totalPages: existingActive.manifest.totalPages,
        retryCount: 0,
        maxRetries,
        lastCheckpointPage: existingActive.manifest.totalPages,
        storageArtifactPrefix: this.storage.isConfigured ? this.storage.buildArtifactPrefix(bookId, existingActive.manifest.versionNumber) : null,
        ocrLanguage,
        forceReprocess: false,
        createdAt: existingActive.createdAt,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
        completedAt: existingActive.createdAt
      };
      this.jobs.set(hitJob.jobId, hitJob);
      return { job: hitJob, reused: true, manifest: existingActive.manifest };
    }
    const inflightKey = `${bookId}:${sourceHash}`;
    if (!forceReprocess) {
      const activeJobId = this.inflightKeyToJob.get(inflightKey);
      const activeJob = activeJobId ? this.jobs.get(activeJobId) : null;
      if (activeJob && (activeJob.status === "queued" || activeJob.status === "processing")) {
        return { job: activeJob, reused: true };
      }
    }
    const persistedManifest = existingActive?.manifest ?? await this.fetchActiveManifest(bookId, userToken);
    const nextVersion = persistedManifest ? persistedManifest.versionNumber + 1 : 1;
    const jobId = crypto7.randomUUID();
    const documentVersionId = crypto7.randomUUID();
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const abortController = new AbortController();
    const artifactPrefix = this.storage.isConfigured ? this.storage.buildArtifactPrefix(bookId, nextVersion) : null;
    const job = {
      jobId,
      bookId,
      documentVersionId,
      requestedBy: userId ?? null,
      sourceUrl,
      sourceHash,
      status: "queued",
      stage: "queued",
      progress: 0,
      processedPages: 0,
      totalPages: 1,
      retryCount: 0,
      maxRetries,
      lastCheckpointPage: 0,
      storageArtifactPrefix: artifactPrefix,
      ocrLanguage,
      forceReprocess,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    this.jobs.set(jobId, job);
    this.jobControllers.set(jobId, abortController);
    this.inflightKeyToJob.set(inflightKey, jobId);
    this.emitJobUpdate(job);
    void this.persistJobToSupabase(job, userToken);
    const checkpointPath = this.storage.buildCheckpointPath(bookId, jobId);
    const runPromise = (async () => {
      let acquiredSlot = false;
      try {
        await this.acquireWorkerSlot(abortController.signal);
        acquiredSlot = true;
        if (abortController.signal.aborted || job.status === "cancelled") {
          throw new PdfValidationError("PDF processing job was cancelled.", 499, "JOB_CANCELLED");
        }
        job.status = "processing";
        job.stage = "validating_pdf";
        job.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
        this.emitJobUpdate(job);
        void this.persistJobToSupabase(job, userToken);
        let bundle = null;
        let lastErr;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          assertNotCancelled(abortController.signal);
          try {
            bundle = await this.pipelineRunner({
              bookId,
              documentVersionId,
              version: nextVersion,
              sourceUrl,
              sourceHash,
              pdfBytes,
              title,
              author,
              ocrLanguage,
              maxPages,
              signal: abortController.signal,
              onProgress: (ev) => {
                if (job.status === "cancelled") return;
                job.stage = ev.stage;
                job.processedPages = ev.processedPages;
                job.totalPages = ev.totalPages;
                job.progress = Number(ev.progress.toFixed(3));
                job.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
                this.emitJobUpdate(job);
              },
              onCheckpoint: (cp) => {
                if (job.status === "cancelled") return;
                job.lastCheckpointPage = cp.lastCompletedPage;
                job.totalPages = cp.totalPages;
                job.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
                this.emitJobUpdate(job);
                void this.persistJobToSupabase(job, userToken);
                if (this.storage.isConfigured) {
                  void this.storage.uploadJsonArtifact(
                    checkpointPath,
                    {
                      jobId,
                      bookId,
                      documentVersionId,
                      lastCompletedPage: cp.lastCompletedPage,
                      totalPages: cp.totalPages,
                      updatedAt: job.updatedAt
                    },
                    userToken
                  );
                }
              }
            });
            break;
          } catch (attemptErr) {
            lastErr = attemptErr;
            const errCode = attemptErr instanceof PdfValidationError ? attemptErr.code : "PIPELINE_ERROR";
            if (abortController.signal.aborted || NON_RETRYABLE_ERROR_CODES.has(errCode) || attempt >= maxRetries) {
              throw attemptErr;
            }
            job.retryCount = attempt + 1;
            job.stage = "queued";
            job.errorCode = errCode;
            job.errorMessage = `Transient error; retrying (${job.retryCount}/${maxRetries})...`;
            job.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
            this.emitJobUpdate(job);
            void this.persistJobToSupabase(job, userToken);
            await sleepWithSignal(this.retryBaseDelayMs * 2 ** attempt, abortController.signal);
          }
        }
        if (!bundle) {
          throw lastErr || new PdfValidationError("PDF processing failed.", 500, "PIPELINE_FAILED");
        }
        assertNotCancelled(abortController.signal);
        const validation = validateSemanticDocument(bundle);
        if (!validation.valid) {
          throw new PdfValidationError(
            `Semantic output validation failed: ${validation.errors.slice(0, 3).join("; ")}`,
            500,
            "SCHEMA_VALIDATION_FAILED"
          );
        }
        const artifactMeta = await this.persistStorageArtifacts(bundle, userToken);
        await this.persistBundleToSupabase(bundle, sourceUrl, artifactMeta, userId, userToken);
        assertNotCancelled(abortController.signal);
        this.storeBundleInMemory(bundle);
        this.persistBundleToDisk(bundle);
        job.status = "completed";
        job.stage = "completed";
        job.progress = 1;
        job.processedPages = bundle.manifest.totalPages;
        job.totalPages = bundle.manifest.totalPages;
        job.lastCheckpointPage = bundle.manifest.totalPages;
        job.errorCode = void 0;
        job.errorMessage = void 0;
        job.completedAt = (/* @__PURE__ */ new Date()).toISOString();
        job.updatedAt = job.completedAt;
        this.emitJobUpdate(job);
        await this.persistJobToSupabase(job, userToken);
        void this.storage.deleteArtifacts([checkpointPath], userToken);
      } catch (err) {
        const isCancelled = abortController.signal.aborted || err instanceof PdfValidationError && err.code === "JOB_CANCELLED" || job.status === "cancelled";
        if (isCancelled) {
          const nowCancelled = (/* @__PURE__ */ new Date()).toISOString();
          job.status = "cancelled";
          job.stage = "cancelled";
          job.errorCode = "JOB_CANCELLED";
          job.errorMessage = "PDF processing job cancelled.";
          job.cancelledAt = job.cancelledAt || nowCancelled;
          job.updatedAt = nowCancelled;
        } else {
          job.status = "failed";
          job.stage = "failed";
          job.errorCode = err instanceof PdfValidationError ? err.code : "PDF_PROCESSING_FAILED";
          job.errorMessage = err instanceof Error ? err.message : "PDF conversion failed.";
          job.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
        }
        this.emitJobUpdate(job);
        await this.persistJobToSupabase(job, userToken);
        void this.storage.deleteArtifacts([checkpointPath], userToken);
      } finally {
        if (acquiredSlot) {
          this.releaseWorkerSlot();
        }
        this.jobControllers.delete(jobId);
        if (this.inflightKeyToJob.get(inflightKey) === jobId) {
          this.inflightKeyToJob.delete(inflightKey);
        }
      }
    })();
    if (waitForCompletion) {
      await runPromise;
      const doneBundle = job.status === "completed" ? this.getActiveBundle(bookId) : null;
      return {
        job,
        reused: false,
        manifest: doneBundle?.manifest
      };
    }
    return { job, reused: false };
  }
};

// src/lib/pdf-engine/pdfRoutes.ts
function isSameOriginMutationAllowed(req, allowedOrigins) {
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim()) {
    return allowedOrigins.has(origin.trim());
  }
  const hasCustomHeader = req.headers["x-requested-with"] === "XMLHttpRequest";
  const hasBearer = typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ");
  return hasCustomHeader || hasBearer || req.headers.origin === void 0;
}
function sanitizeId(raw, label = "identifier") {
  const val = Array.isArray(raw) ? raw[0] : raw;
  const clean = String(val || "").trim();
  if (!clean || clean.length > 140 || /[/\\]/.test(clean) || clean.includes("..") || /\0/.test(clean)) {
    throw new PdfValidationError(`Invalid ${label} format.`, 400, "INVALID_ID");
  }
  return clean;
}
function parseOptionalAuthToken(req) {
  const raw = req.headers.authorization;
  if (typeof raw === "string" && raw.startsWith("Bearer ")) {
    const t = raw.slice(7).trim();
    return t || null;
  }
  return null;
}
function validateProcessPayload(rawBody) {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    throw new PdfValidationError("Request body must be a JSON object.", 400, "INVALID_BODY");
  }
  const body = rawBody;
  const bookId = sanitizeId(typeof body.bookId === "string" ? body.bookId : "", "bookId");
  const sourceUrl = typeof body.sourceUrl === "string" ? body.sourceUrl.trim() : "";
  if (!sourceUrl || sourceUrl.length > 2048) {
    throw new PdfValidationError("A valid sourceUrl is required.", 400, "MISSING_SOURCE_URL");
  }
  const maxPagesRaw = body.maxPages;
  let maxPages;
  if (maxPagesRaw !== void 0) {
    const num = Number(maxPagesRaw);
    if (!Number.isFinite(num) || num < 1 || num > 5e3) {
      throw new PdfValidationError("maxPages must be between 1 and 5000.", 400, "INVALID_MAX_PAGES");
    }
    maxPages = Math.floor(num);
  }
  return {
    bookId,
    sourceUrl,
    title: typeof body.title === "string" ? body.title.trim().slice(0, 220) : void 0,
    author: typeof body.author === "string" ? body.author.trim().slice(0, 180) : void 0,
    ocrLanguage: typeof body.ocrLanguage === "string" ? body.ocrLanguage.trim().slice(0, 32) : void 0,
    forceReprocess: Boolean(body.forceReprocess),
    wait: Boolean(body.wait),
    maxPages
  };
}
function logPdfRequest(req, statusCode, startedAt, meta) {
  const durationMs = Date.now() - startedAt;
  console.info(
    JSON.stringify({
      event: "pdf_engine_api",
      method: req.method,
      path: req.path,
      statusCode,
      durationMs,
      ...meta?.bookId ? { bookId: meta.bookId } : {},
      ...meta?.jobId ? { jobId: meta.jobId } : {},
      ...meta?.code ? { code: meta.code } : {}
    })
  );
}
function registerPdfEngineRoutes(app, deps) {
  const { manager, verifyStrictAuth: verifyStrictAuth2, checkRateLimit: checkRateLimit2, getAllowedOrigins } = deps;
  const authorizer = deps.authorizer || createSupabaseBookAuthorizer({
    supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
    supabaseAnonKey: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    supabaseSecretKey: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  });
  async function resolveOptionalAuth(req) {
    const hasAuthHeader = Boolean(req.headers.authorization?.trim());
    if (!hasAuthHeader) return { authenticated: false };
    return verifyStrictAuth2(req);
  }
  app.post("/api/pdf/process", async (req, res) => {
    const startedAt = Date.now();
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      logPdfRequest(req, 403, startedAt, { code: "CSRF_REJECTED" });
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth2(req);
    if (!auth.authenticated || !auth.userId) {
      logPdfRequest(req, 401, startedAt, { code: "UNAUTHORIZED" });
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit2(`pdf_proc:${auth.userId}`, 60)) {
      logPdfRequest(req, 429, startedAt, { code: "RATE_LIMITED" });
      return res.status(429).json({ error: "Too many PDF processing requests.", code: "RATE_LIMITED" });
    }
    let parsedBookId;
    try {
      const payload = validateProcessPayload(req.body);
      parsedBookId = payload.bookId;
      const access = await authorizer.getBookAccess(payload.bookId, auth.token);
      assertBookMutationAuthorized({ access, callerUserId: auth.userId });
      const result = await manager.enqueueProcess({
        bookId: payload.bookId,
        sourceUrl: payload.sourceUrl,
        title: payload.title,
        author: payload.author,
        ocrLanguage: payload.ocrLanguage,
        forceReprocess: payload.forceReprocess,
        maxPages: payload.maxPages,
        userId: auth.userId,
        userToken: auth.token,
        waitForCompletion: payload.wait
      });
      const statusCode = result.job.status === "completed" ? 200 : 202;
      logPdfRequest(req, statusCode, startedAt, { bookId: payload.bookId, jobId: result.job.jobId });
      return res.status(statusCode).json({
        job: result.job,
        reused: result.reused,
        manifest: result.manifest ?? null
      });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        logPdfRequest(req, err.status, startedAt, { bookId: parsedBookId, code: err.code });
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      logPdfRequest(req, 500, startedAt, { bookId: parsedBookId, code: "PDF_ENGINE_ERROR" });
      return res.status(500).json({ error: "Unable to queue PDF processing job.", code: "PDF_ENGINE_ERROR" });
    }
  });
  app.get("/api/pdf/process/:jobId", async (req, res) => {
    const startedAt = Date.now();
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit2(`pdf_job_poll:${auth.userId || req.ip || "local"}`, 240)) {
      return res.status(429).json({ error: "Too many job status requests.", code: "RATE_LIMITED" });
    }
    try {
      const jobId = sanitizeId(req.params.jobId, "jobId");
      const job = await manager.fetchJob(jobId, auth.token);
      if (!job) {
        logPdfRequest(req, 404, startedAt, { jobId, code: "JOB_NOT_FOUND" });
        return res.status(404).json({ error: "Processing job not found.", code: "JOB_NOT_FOUND" });
      }
      const access = await authorizer.getBookAccess(job.bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });
      logPdfRequest(req, 200, startedAt, { bookId: job.bookId, jobId });
      return res.json({ job });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to fetch job status.", code: "PDF_ENGINE_ERROR" });
    }
  });
  app.get("/api/pdf/process/:jobId/events", async (req, res) => {
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }
    try {
      const jobId = sanitizeId(req.params.jobId, "jobId");
      const job = await manager.fetchJob(jobId, auth.token);
      if (!job) {
        return res.status(404).json({ error: "Processing job not found.", code: "JOB_NOT_FOUND" });
      }
      const access = await authorizer.getBookAccess(job.bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      if (typeof res.flushHeaders === "function") {
        res.flushHeaders();
      }
      const writeEvent = (eventName, data) => {
        if (res.writableEnded) return;
        res.write(`event: ${eventName}
data: ${JSON.stringify({ job: data })}

`);
      };
      writeEvent("progress", job);
      if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") {
        writeEvent("done", job);
        res.end();
        return;
      }
      let closed = false;
      let unsubscribe = null;
      let heartbeat = null;
      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        if (!res.writableEnded) {
          res.end();
        }
      };
      unsubscribe = manager.subscribeJobEvents(jobId, (updated) => {
        writeEvent("progress", updated);
        if (updated.status === "completed" || updated.status === "failed" || updated.status === "cancelled") {
          writeEvent("done", updated);
          cleanup();
        }
      });
      heartbeat = setInterval(() => {
        if (!res.writableEnded) {
          res.write(": keep-alive\n\n");
        }
      }, 15e3);
      req.on("close", cleanup);
      res.on("close", cleanup);
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to open progress stream.", code: "PDF_ENGINE_ERROR" });
    }
  });
  app.post("/api/pdf/process/:jobId/cancel", async (req, res) => {
    const startedAt = Date.now();
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth2(req);
    if (!auth.authenticated || !auth.userId) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit2(`pdf_cancel:${auth.userId}`, 40)) {
      return res.status(429).json({ error: "Too many cancel requests.", code: "RATE_LIMITED" });
    }
    try {
      const jobId = sanitizeId(req.params.jobId, "jobId");
      const existing = await manager.fetchJob(jobId, auth.token);
      if (!existing) {
        return res.status(404).json({ error: "Processing job not found.", code: "JOB_NOT_FOUND" });
      }
      const access = await authorizer.getBookAccess(existing.bookId, auth.token);
      assertBookMutationAuthorized({ access, callerUserId: auth.userId });
      const updated = await manager.cancelJob({ jobId, userToken: auth.token });
      logPdfRequest(req, 200, startedAt, { bookId: existing.bookId, jobId });
      return res.json({ job: updated });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to cancel processing job.", code: "PDF_ENGINE_ERROR" });
    }
  });
  app.get("/api/pdf/documents/:documentId", async (req, res) => {
    const startedAt = Date.now();
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit2(`pdf_doc:${auth.userId || req.ip || "local"}`, 180)) {
      return res.status(429).json({ error: "Too many document requests.", code: "RATE_LIMITED" });
    }
    try {
      const documentId = sanitizeId(req.params.documentId, "documentId");
      const bundle = manager.getActiveBundle(documentId);
      const bookId = bundle?.manifest.bookId || documentId;
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });
      const manifest = await manager.fetchActiveManifest(documentId, auth.token);
      if (!manifest) {
        return res.status(404).json({ error: "Processed flowing document not found.", code: "DOCUMENT_NOT_FOUND" });
      }
      const includeBlocks = req.query.includeBlocks === "1" || req.query.includeBlocks === "true";
      const activeBundle = includeBlocks ? manager.getActiveBundle(documentId) : null;
      logPdfRequest(req, 200, startedAt, { bookId: manifest.bookId });
      return res.json({
        manifest,
        blocks: includeBlocks && activeBundle ? activeBundle.allBlocks : void 0
      });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to load flowing document.", code: "PDF_ENGINE_ERROR" });
    }
  });
  app.get("/api/pdf/documents/:documentId/chapters/:chapterId", async (req, res) => {
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit2(`pdf_ch:${auth.userId || req.ip || "local"}`, 300)) {
      return res.status(429).json({ error: "Too many chapter requests.", code: "RATE_LIMITED" });
    }
    try {
      const documentId = sanitizeId(req.params.documentId, "documentId");
      const chapterId = sanitizeId(req.params.chapterId, "chapterId");
      const bundle = manager.getActiveBundle(documentId);
      const bookId = bundle?.manifest.bookId || documentId;
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });
      const chapter = await manager.fetchChapter(documentId, chapterId, auth.token);
      if (!chapter) {
        return res.status(404).json({ error: "Chapter not found.", code: "CHAPTER_NOT_FOUND" });
      }
      return res.json({ chapter });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to load chapter.", code: "PDF_ENGINE_ERROR" });
    }
  });
  app.get("/api/pdf/documents/:documentId/search", async (req, res) => {
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit2(`pdf_search:${auth.userId || req.ip || "local"}`, 120)) {
      return res.status(429).json({ error: "Too many search requests.", code: "RATE_LIMITED" });
    }
    try {
      const documentId = sanitizeId(req.params.documentId, "documentId");
      const bundle = manager.getActiveBundle(documentId);
      const bookId = bundle?.manifest.bookId || documentId;
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });
      const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
      if (!q || q.length > 200) {
        return res.status(400).json({ error: "Search query 'q' (1-200 chars) is required.", code: "MISSING_QUERY" });
      }
      const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 60));
      const hits = await manager.searchDocument(documentId, q, limit, auth.token);
      return res.json({ query: q, total: hits.length, hits });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Search failed.", code: "PDF_ENGINE_ERROR" });
    }
  });
  app.post("/api/pdf/documents/:documentId/reprocess", async (req, res) => {
    const startedAt = Date.now();
    if (!isSameOriginMutationAllowed(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth2(req);
    if (!auth.authenticated || !auth.userId) {
      return res.status(401).json({
        error: auth.error || "Authentication required to reprocess document.",
        code: "UNAUTHORIZED"
      });
    }
    if (!checkRateLimit2(`pdf_reprocess:${auth.userId}`, 15)) {
      return res.status(429).json({ error: "Too many reprocess requests.", code: "RATE_LIMITED" });
    }
    try {
      const documentId = sanitizeId(req.params.documentId, "documentId");
      const body = req.body || {};
      const existing = manager.getActiveBundle(documentId);
      const bookId = existing?.manifest.bookId || documentId;
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookMutationAuthorized({ access, callerUserId: auth.userId });
      const latestJob = await manager.fetchLatestJobForBook(bookId, auth.token);
      const sourceUrl = typeof body.sourceUrl === "string" && body.sourceUrl.trim() || latestJob?.sourceUrl || access.bookUrl || "";
      if (!sourceUrl) {
        return res.status(400).json({
          error: "sourceUrl is required to reprocess this document.",
          code: "MISSING_SOURCE_URL"
        });
      }
      const result = await manager.enqueueProcess({
        bookId,
        sourceUrl,
        title: typeof body.title === "string" ? body.title.trim().slice(0, 220) : existing?.title,
        author: typeof body.author === "string" ? body.author.trim().slice(0, 180) : existing?.author,
        ocrLanguage: typeof body.ocrLanguage === "string" ? body.ocrLanguage.trim().slice(0, 32) : existing?.manifest.primaryLanguage,
        forceReprocess: true,
        maxPages: typeof body.maxPages === "number" ? body.maxPages : void 0,
        userId: auth.userId,
        userToken: auth.token,
        waitForCompletion: Boolean(body.wait)
      });
      const statusCode = result.job.status === "completed" ? 200 : 202;
      logPdfRequest(req, statusCode, startedAt, { bookId, jobId: result.job.jobId });
      return res.status(statusCode).json({
        job: result.job,
        manifest: result.manifest ?? null
      });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        logPdfRequest(req, err.status, startedAt, { code: err.code });
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      logPdfRequest(req, 500, startedAt, { code: "PDF_ENGINE_ERROR" });
      return res.status(500).json({ error: "Failed to start reprocessing.", code: "PDF_ENGINE_ERROR" });
    }
  });
  app.get("/api/pdf/documents/:documentId/status", async (req, res) => {
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit2(`pdf_status:${auth.userId || req.ip || "local"}`, 240)) {
      return res.status(429).json({ error: "Too many status requests.", code: "RATE_LIMITED" });
    }
    try {
      const documentId = sanitizeId(req.params.documentId, "documentId");
      const bundle = manager.getActiveBundle(documentId);
      const bookId = bundle?.manifest.bookId || documentId;
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });
      const manifest = await manager.fetchActiveManifest(documentId, auth.token);
      const latestJob = await manager.fetchLatestJobForBook(manifest?.bookId || documentId, auth.token);
      if (!manifest && !latestJob) {
        return res.json({
          documentId,
          ready: false,
          status: "not_processed",
          version: 0,
          job: null
        });
      }
      return res.json({
        documentId,
        ready: Boolean(manifest && manifest.status === "completed"),
        status: latestJob && latestJob.status !== "completed" ? latestJob.status : manifest?.status ?? "not_processed",
        version: manifest?.versionNumber ?? 0,
        sourceType: bundle?.sourceType ?? null,
        language: manifest?.primaryLanguage ?? null,
        totalPages: manifest?.totalPages ?? latestJob?.totalPages ?? 0,
        totalBlocks: manifest?.totalBlocks ?? 0,
        chapterCount: manifest?.chapters.length ?? 0,
        ocrUsed: bundle?.ocrUsed ?? false,
        qualityReport: manifest?.qualityReport ?? null,
        job: latestJob ?? null
      });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to load document status.", code: "PDF_ENGINE_ERROR" });
    }
  });
  app.get("/api/pdf/documents/:documentId/source-url", async (req, res) => {
    const auth = await resolveOptionalAuth(req);
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: auth.error || "Unauthorized", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit2(`pdf_src_url:${auth.userId || req.ip || "local"}`, 120)) {
      return res.status(429).json({ error: "Too many source URL requests.", code: "RATE_LIMITED" });
    }
    try {
      const documentId = sanitizeId(req.params.documentId, "documentId");
      const bundle = manager.getActiveBundle(documentId);
      const bookId = bundle?.manifest.bookId || documentId;
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });
      const latestJob = await manager.fetchLatestJobForBook(bookId, auth.token);
      const rawUrl = access.bookUrl || latestJob?.sourceUrl || "";
      if (!rawUrl) {
        return res.status(404).json({ error: "Original PDF source not found.", code: "SOURCE_NOT_FOUND" });
      }
      const resolved = await manager.resolveAuthorizedSourceUrl({
        sourceUrl: rawUrl,
        expiresInSeconds: 900,
        userToken: parseOptionalAuthToken(req)
      });
      return res.json({
        bookId,
        url: resolved.url,
        signed: resolved.signed,
        expiresInSeconds: resolved.signed ? 900 : null
      });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to resolve PDF source URL.", code: "PDF_ENGINE_ERROR" });
    }
  });
}

// src/lib/compression/optimizationManager.ts
import crypto10 from "node:crypto";
import fs10 from "node:fs";
import os4 from "node:os";
import path9 from "node:path";

// src/lib/compression/comicOptimizer.ts
import { execFile as execFile4 } from "node:child_process";
import fs7 from "node:fs";
import path7 from "node:path";
import { promisify as promisify4 } from "node:util";
import JSZip from "jszip";

// src/lib/compression/imageProcessor.ts
import { execFile as execFile3 } from "node:child_process";
import crypto9 from "node:crypto";
import fs6 from "node:fs";
import os3 from "node:os";
import path6 from "node:path";
import { promisify as promisify3 } from "node:util";

// src/lib/compression/safety.ts
import crypto8 from "node:crypto";
import fs5 from "node:fs";
import path5 from "node:path";
var DEFAULT_MIN_SAVINGS_RATIO = 0.05;
var DEFAULT_OPTIMIZATION_TIMEOUT_MS = 18e4;
var MAX_OPTIMIZABLE_FILE_BYTES = 200 * 1024 * 1024;
function evaluateAtomicReplacement(params) {
  const {
    originalSizeBytes,
    optimizedSizeBytes,
    pageOrChapterCount,
    minSavingsRatio = DEFAULT_MIN_SAVINGS_RATIO
  } = params;
  if (!Number.isFinite(optimizedSizeBytes) || optimizedSizeBytes <= 0) {
    return {
      shouldReplace: false,
      reason: "INVALID_OUTPUT_EMPTY",
      originalSizeBytes,
      optimizedSizeBytes: Math.max(0, optimizedSizeBytes || 0),
      savingsBytes: 0,
      savingsPercent: 0
    };
  }
  if (!Number.isFinite(pageOrChapterCount) || pageOrChapterCount <= 0) {
    return {
      shouldReplace: false,
      reason: "INVALID_OUTPUT_STRUCTURE",
      originalSizeBytes,
      optimizedSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0
    };
  }
  if (!Number.isFinite(originalSizeBytes) || originalSizeBytes <= 0) {
    return {
      shouldReplace: false,
      reason: "NO_SIZE_REDUCTION",
      originalSizeBytes: 0,
      optimizedSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0
    };
  }
  const savingsBytes = originalSizeBytes - optimizedSizeBytes;
  const savingsRatio = savingsBytes / originalSizeBytes;
  const savingsPercent = Number((savingsRatio * 100).toFixed(2));
  if (optimizedSizeBytes >= originalSizeBytes) {
    return {
      shouldReplace: false,
      reason: "NO_SIZE_REDUCTION",
      originalSizeBytes,
      optimizedSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0
    };
  }
  if (savingsRatio <= minSavingsRatio) {
    return {
      shouldReplace: false,
      reason: "BELOW_MIN_SAVINGS_THRESHOLD",
      originalSizeBytes,
      optimizedSizeBytes,
      savingsBytes,
      savingsPercent
    };
  }
  return {
    shouldReplace: true,
    reason: "SAVINGS_THRESHOLD_MET",
    originalSizeBytes,
    optimizedSizeBytes,
    savingsBytes,
    savingsPercent
  };
}
function sanitizeFileStem(rawName) {
  const base = path5.basename(rawName || "book").replace(/\.[^.]+$/, "");
  const clean = base.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  return (clean || "book").slice(0, 80);
}
function buildOptimizedFilename(originalName, targetExt) {
  const cleanOriginal = path5.basename(originalName || "book.pdf");
  const extFromName = path5.extname(cleanOriginal).replace(/^\./, "").toLowerCase();
  const ext = (targetExt || extFromName || "pdf").replace(/[^a-z0-9]/gi, "").toLowerCase();
  const stem = sanitizeFileStem(cleanOriginal).replace(/^optimized_+/i, "");
  return `optimized_${stem}.${ext}`;
}
function buildOptimizedStoragePath(userId, originalName, targetExt) {
  const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  const rand = crypto8.randomBytes(4).toString("hex");
  const optimizedName = buildOptimizedFilename(originalName, targetExt);
  return `${safeUser}/files/${Date.now()}_${rand}_${optimizedName}`;
}
function buildCoverStoragePaths(userId, uniqueSeed) {
  const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  const seed = (uniqueSeed || `${Date.now()}_${crypto8.randomBytes(4).toString("hex")}`).replace(
    /[^a-zA-Z0-9_-]/g,
    "_"
  );
  return {
    coverObjectPath: `${safeUser}/covers/${seed}.webp`,
    thumbnailObjectPath: `${safeUser}/covers/${seed}_thumb_300.webp`
  };
}
function assertSafeZipEntryPath(entryName) {
  if (!entryName || entryName.includes("\0") || entryName.includes("\\") || entryName.startsWith("/")) {
    throw new Error(`Unsafe archive entry path rejected: "${entryName}"`);
  }
  const normalized = path5.posix.normalize(entryName);
  if (!normalized || normalized === "." || normalized === ".." || normalized.startsWith("../") || normalized.includes("/../") || normalized.startsWith("/")) {
    throw new Error(`Archive path traversal detected in "${entryName}"`);
  }
  return normalized;
}
function resolveConstrainedPath(baseDir, fileName) {
  const resolvedBase = path5.resolve(baseDir);
  const safeName = path5.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, "_");
  const fullPath = path5.resolve(resolvedBase, safeName);
  if (fullPath !== resolvedBase && !fullPath.startsWith(resolvedBase + path5.sep)) {
    throw new Error(`Path escape rejected for "${fileName}"`);
  }
  return fullPath;
}
function detectBookFormat(params) {
  const { fileName, mimeType, magicBytes } = params;
  if (magicBytes && magicBytes.length >= 4) {
    const headStr = Buffer.from(magicBytes.subarray(0, Math.min(1024, magicBytes.length))).toString("latin1");
    if (headStr.includes("%PDF-")) return "pdf";
    if (magicBytes[0] === 82 && magicBytes[1] === 97 && magicBytes[2] === 114 && magicBytes[3] === 33) {
      return "cbr";
    }
    if (magicBytes[0] === 80 && magicBytes[1] === 75) {
      const lower = (fileName || "").toLowerCase();
      if (lower.endsWith(".cbz") || mimeType?.includes("comicbook+zip") || mimeType?.includes("x-cbz")) {
        return "cbz";
      }
      if (headStr.includes("application/epub+zip") || lower.endsWith(".epub") || mimeType?.includes("epub")) {
        return "epub";
      }
    }
  }
  const ext = path5.extname((fileName || "").split("?")[0]).toLowerCase();
  if (ext === ".pdf" || mimeType === "application/pdf") return "pdf";
  if (ext === ".epub" || mimeType === "application/epub+zip") return "epub";
  if (ext === ".cbz" || mimeType === "application/vnd.comicbook+zip" || mimeType === "application/x-cbz") {
    return "cbz";
  }
  if (ext === ".cbr" || mimeType === "application/vnd.comicbook-rar" || mimeType === "application/x-cbr") {
    return "cbr";
  }
  return null;
}
async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto8.createHash("sha256");
    const stream = fs5.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}
function sha256Buffer(buffer) {
  return crypto8.createHash("sha256").update(buffer).digest("hex");
}
function minifyCssSafe(css) {
  if (!css || css.length < 32) return css;
  return css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").replace(/\s*([{}:;,>~])\s*/g, "$1").replace(/;}/g, "}").trim();
}
function minifyHtmlSafe(html) {
  if (!html || html.length < 48) return html;
  const preserved = [];
  const tokenPrefix = "__SV_PRESERVE_BLOCK_";
  let masked = html.replace(
    /<(pre|code|textarea|script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,
    (match) => {
      const idx = preserved.length;
      preserved.push(match);
      return `${tokenPrefix}${idx}__`;
    }
  );
  masked = masked.replace(/<!--(?!\[if)[\s\S]*?-->/g, "");
  masked = masked.replace(/>\s+</g, "><").replace(/[ \t\r\n]{2,}/g, " ").trim();
  return masked.replace(/__SV_PRESERVE_BLOCK_(\d+)__/g, (_, i) => preserved[Number(i)] ?? "");
}
function minifySvgSafe(svg) {
  if (!svg || svg.length < 48) return svg;
  return svg.replace(/<!--[\s\S]*?-->/g, "").replace(/>\s+</g, "><").replace(/[ \t\r\n]{2,}/g, " ").trim();
}

// src/lib/compression/imageProcessor.ts
var execFileAsync3 = promisify3(execFile3);
var cachedSharp;
var cachedPillow;
async function getSharpFactory() {
  if (cachedSharp !== void 0) return cachedSharp;
  try {
    const modName = "sharp";
    const mod = await import(
      /* @vite-ignore */
      modName
    );
    cachedSharp = typeof mod.default === "function" ? mod.default : null;
  } catch {
    cachedSharp = null;
  }
  return cachedSharp;
}
async function hasPythonPillow() {
  if (cachedPillow !== void 0) return cachedPillow;
  try {
    await execFileAsync3(
      process.env.PDF_PYTHON_BIN || "python3",
      ["-c", "from PIL import Image; print('ok')"],
      { timeout: 3e3 }
    );
    cachedPillow = true;
  } catch {
    cachedPillow = false;
  }
  return cachedPillow;
}
async function detectImageCapabilities() {
  const [sharpFn, pillowOk] = await Promise.all([getSharpFactory(), hasPythonPillow()]);
  return { sharp: Boolean(sharpFn), pillow: pillowOk };
}
async function optimizeImageBuffer(inputBuffer, options = {}) {
  const {
    sourceExtension = "jpg",
    targetFormat = "auto",
    maxWidth = 1600,
    quality = 80,
    convertOpaquePngTo = "webp"
  } = options;
  const normalizedExt = sourceExtension.toLowerCase().replace(/^\./, "");
  const fallbackExt = normalizedExt === "png" ? "png" : normalizedExt === "webp" ? "webp" : "jpeg";
  const sharpFactory = await getSharpFactory();
  if (sharpFactory) {
    try {
      const base = sharpFactory(inputBuffer).rotate();
      const meta = await base.metadata();
      let isTransparent = Boolean(meta.hasAlpha);
      if (isTransparent && normalizedExt === "png") {
        try {
          const stats = await sharpFactory(inputBuffer).stats();
          if (stats.isOpaque) isTransparent = false;
        } catch {
        }
      }
      let chosenFormat;
      if (targetFormat !== "auto") {
        chosenFormat = targetFormat;
      } else if (normalizedExt === "png") {
        chosenFormat = !isTransparent && convertOpaquePngTo ? convertOpaquePngTo : "png";
      } else if (normalizedExt === "webp") {
        chosenFormat = "webp";
      } else {
        chosenFormat = "jpeg";
      }
      let pipeline = sharpFactory(inputBuffer).rotate();
      if (maxWidth > 0 && meta.width && meta.width > maxWidth) {
        pipeline = pipeline.resize({ width: maxWidth, withoutEnlargement: true });
      }
      if (chosenFormat === "webp") {
        pipeline = pipeline.webp({ quality, effort: 4 });
      } else if (chosenFormat === "jpeg") {
        pipeline = pipeline.jpeg({ quality, progressive: true, mozjpeg: true });
      } else {
        pipeline = pipeline.png({ compressionLevel: 9, palette: true, quality });
      }
      const outBuf = await pipeline.toBuffer();
      return {
        buffer: outBuf,
        mimeType: `image/${chosenFormat}`,
        extension: chosenFormat,
        width: meta.width,
        height: meta.height,
        hasAlpha: isTransparent,
        reencoded: true,
        processor: "sharp"
      };
    } catch {
    }
  }
  if (await hasPythonPillow()) {
    const tmpDir = fs6.mkdtempSync(path6.join(os3.tmpdir(), "sv-img-"));
    const id = crypto9.randomUUID();
    const inPath = resolveConstrainedPath(tmpDir, `${id}_in.${normalizedExt || "bin"}`);
    const outPath = resolveConstrainedPath(tmpDir, `${id}_out.bin`);
    try {
      fs6.writeFileSync(inPath, inputBuffer, { mode: 384 });
      const pyScript = `
import json, sys
from PIL import Image, ImageOps
in_p, out_p, target_fmt, max_w, qual, conv_png = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]), sys.argv[6]
im = Image.open(in_p)
im = ImageOps.exif_transpose(im)
has_alpha = im.mode in ("RGBA", "LA") or ("transparency" in im.info)
if has_alpha and im.mode in ("RGBA", "LA"):
    alpha_band = im.getchannel("A")
    lo, hi = alpha_band.getextrema()
    if lo == 255:
        has_alpha = False
if max_w > 0 and im.width > max_w:
    ratio = max_w / float(im.width)
    im = im.resize((max_w, max(1, int(round(im.height * ratio)))), Image.Resampling.LANCZOS)
if target_fmt == "auto":
    if in_p.lower().endswith(".png"):
        chosen = conv_png if (not has_alpha and conv_png in ("webp", "jpeg")) else "png"
    elif in_p.lower().endswith(".webp"):
        chosen = "webp"
    else:
        chosen = "jpeg"
else:
    chosen = target_fmt
if chosen in ("jpeg",) and im.mode not in ("RGB", "L"):
    im = im.convert("RGB")
elif chosen == "webp" and im.mode not in ("RGB", "RGBA"):
    im = im.convert("RGBA" if has_alpha else "RGB")
save_kwargs = {"quality": qual}
if chosen == "jpeg":
    save_kwargs["optimize"] = True
    save_kwargs["progressive"] = True
elif chosen == "webp":
    save_kwargs["method"] = 4
elif chosen == "png":
    save_kwargs = {"optimize": True}
im.save(out_p, format=chosen.upper(), **save_kwargs)
print(json.dumps({"ext": chosen, "hasAlpha": has_alpha, "width": im.width, "height": im.height}))
`;
      const { stdout } = await execFileAsync3(
        process.env.PDF_PYTHON_BIN || "python3",
        ["-c", pyScript, inPath, outPath, targetFormat, String(maxWidth), String(quality), convertOpaquePngTo || "none"],
        { timeout: 3e4 }
      );
      if (fs6.existsSync(outPath)) {
        const meta = JSON.parse(stdout.trim());
        const outBuf = fs6.readFileSync(outPath);
        return {
          buffer: outBuf,
          mimeType: `image/${meta.ext}`,
          extension: meta.ext,
          width: meta.width,
          height: meta.height,
          hasAlpha: Boolean(meta.hasAlpha),
          reencoded: true,
          processor: "pillow"
        };
      }
    } catch {
    } finally {
      try {
        fs6.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
      }
    }
  }
  return {
    buffer: inputBuffer,
    mimeType: `image/${fallbackExt}`,
    extension: fallbackExt,
    hasAlpha: fallbackExt === "png",
    reencoded: false,
    processor: "none"
  };
}

// src/lib/compression/comicOptimizer.ts
var execFileAsync4 = promisify4(execFile4);
var COMIC_IMAGE_EXTS = /* @__PURE__ */ new Set([".jpg", ".jpeg", ".png", ".webp"]);
async function probeSevenZip() {
  for (const bin of ["7z", "7za", "unrar"]) {
    try {
      await execFileAsync4(bin, [bin === "unrar" ? "-v" : "--help"], { timeout: 2500 });
      return bin;
    } catch {
    }
  }
  return null;
}
async function optimizeComicArchiveFile(params) {
  const { inputPath, workDir, originalFileName, format, options = {} } = params;
  const {
    maxImageWidth = 1600,
    imageQuality = 80,
    minSavingsRatio = DEFAULT_MIN_SAVINGS_RATIO
  } = options;
  const notes = [];
  if (!fs7.existsSync(inputPath)) {
    return {
      format,
      success: false,
      outputPath: null,
      originalSizeBytes: 0,
      optimizedSizeBytes: 0,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: 0,
      keptOriginal: true,
      linearized: false,
      mimeType: format === "cbz" ? "application/vnd.comicbook+zip" : "application/vnd.comicbook-rar",
      targetExtension: format,
      notes: ["Input comic archive missing."],
      errorCode: "INPUT_MISSING",
      errorMessage: "Input comic archive missing."
    };
  }
  const originalBuffer = fs7.readFileSync(inputPath);
  const originalSizeBytes = originalBuffer.byteLength;
  if (format === "cbr") {
    const extractor = await probeSevenZip();
    if (!extractor) {
      notes.push("CBR extraction binary (7z/unrar) unavailable; preserved original CBR cleanly.");
      return {
        format: "cbr",
        success: true,
        outputPath: null,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        savingsBytes: 0,
        savingsPercent: 0,
        pageOrChapterCount: 1,
        keptOriginal: true,
        linearized: false,
        mimeType: "application/vnd.comicbook-rar",
        targetExtension: "cbr",
        notes
      };
    }
    const extractDir = resolveConstrainedPath(workDir, `cbr_extract_${Date.now()}`);
    fs7.mkdirSync(extractDir, { recursive: true });
    try {
      const args = extractor === "unrar" ? ["x", "-y", inputPath, extractDir] : ["x", "-y", `-o${extractDir}`, inputPath];
      await execFileAsync4(extractor, args, { timeout: 6e4 });
      const tempZip = new JSZip();
      let imageCount = 0;
      const walk = (dir, relBase = "") => {
        for (const item of fs7.readdirSync(dir)) {
          const full = path7.join(dir, item);
          const rel = relBase ? `${relBase}/${item}` : item;
          const st = fs7.statSync(full);
          if (st.isDirectory()) {
            walk(full, rel);
          } else {
            const safeRel = assertSafeZipEntryPath(rel);
            if (COMIC_IMAGE_EXTS.has(path7.posix.extname(safeRel).toLowerCase())) {
              imageCount += 1;
            }
            tempZip.file(safeRel, fs7.readFileSync(full));
          }
        }
      };
      walk(extractDir);
      if (imageCount === 0) throw new Error("No comic image pages extracted from CBR.");
      const tmpCbzPath = resolveConstrainedPath(workDir, `converted_${Date.now()}.cbz`);
      fs7.writeFileSync(tmpCbzPath, await tempZip.generateAsync({ type: "nodebuffer" }));
      const cbzResult = await optimizeComicArchiveFile({
        inputPath: tmpCbzPath,
        workDir,
        originalFileName: originalFileName.replace(/\.cbr$/i, ".cbz"),
        format: "cbz",
        options
      });
      try {
        if (fs7.existsSync(tmpCbzPath)) fs7.unlinkSync(tmpCbzPath);
      } catch {
      }
      if (!cbzResult.keptOriginal && cbzResult.outputPath && cbzResult.optimizedSizeBytes < originalSizeBytes * (1 - minSavingsRatio)) {
        return cbzResult;
      }
      return {
        format: "cbr",
        success: true,
        outputPath: null,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        savingsBytes: 0,
        savingsPercent: 0,
        pageOrChapterCount: imageCount,
        keptOriginal: true,
        linearized: false,
        mimeType: "application/vnd.comicbook-rar",
        targetExtension: "cbr",
        notes: ["Kept original CBR because savings threshold was not exceeded."]
      };
    } catch (err) {
      notes.push(`CBR optimization skipped safely: ${err instanceof Error ? err.message : String(err)}`);
      return {
        format: "cbr",
        success: true,
        outputPath: null,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        savingsBytes: 0,
        savingsPercent: 0,
        pageOrChapterCount: 1,
        keptOriginal: true,
        linearized: false,
        mimeType: "application/vnd.comicbook-rar",
        targetExtension: "cbr",
        notes
      };
    } finally {
      try {
        fs7.rmSync(extractDir, { recursive: true, force: true });
      } catch {
      }
    }
  }
  try {
    const srcZip = await JSZip.loadAsync(originalBuffer);
    const outZip = new JSZip();
    let pageCount = 0;
    let reencodedCount = 0;
    for (const rawName of Object.keys(srcZip.files)) {
      const entry = srcZip.files[rawName];
      if (!entry || entry.dir) continue;
      const safePath = assertSafeZipEntryPath(rawName);
      const rawBuf = await entry.async("nodebuffer");
      const ext = path7.posix.extname(safePath).toLowerCase();
      if (COMIC_IMAGE_EXTS.has(ext)) {
        pageCount += 1;
        const processed = await optimizeImageBuffer(rawBuf, {
          sourceExtension: ext.slice(1),
          targetFormat: "webp",
          maxWidth: maxImageWidth,
          quality: imageQuality
        });
        if (processed.reencoded && processed.buffer.byteLength < rawBuf.byteLength) {
          reencodedCount += 1;
          const nextPath = safePath.slice(0, -ext.length) + `.${processed.extension}`;
          outZip.file(nextPath, processed.buffer, { compression: "DEFLATE", compressionOptions: { level: 6 } });
          continue;
        }
      }
      outZip.file(safePath, rawBuf, { compression: "DEFLATE", compressionOptions: { level: 6 } });
    }
    if (pageCount <= 0) {
      throw new Error("CBZ contains 0 readable comic image pages.");
    }
    const outBuffer = await outZip.generateAsync({ type: "nodebuffer" });
    const decision = evaluateAtomicReplacement({
      originalSizeBytes,
      optimizedSizeBytes: outBuffer.byteLength,
      pageOrChapterCount: pageCount,
      minSavingsRatio
    });
    if (!decision.shouldReplace) {
      notes.push(`Kept original CBZ (${decision.reason}: ${decision.savingsPercent}% change).`);
      return {
        format: "cbz",
        success: true,
        outputPath: null,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        savingsBytes: 0,
        savingsPercent: 0,
        pageOrChapterCount: pageCount,
        keptOriginal: true,
        linearized: false,
        mimeType: "application/vnd.comicbook+zip",
        targetExtension: "cbz",
        notes
      };
    }
    const outputPath = resolveConstrainedPath(workDir, buildOptimizedFilename(originalFileName, "cbz"));
    fs7.writeFileSync(outputPath, outBuffer, { mode: 384 });
    notes.push(`CBZ optimized (${reencodedCount}/${pageCount} pages re-encoded, -${decision.savingsPercent}%).`);
    return {
      format: "cbz",
      success: true,
      outputPath,
      originalSizeBytes,
      optimizedSizeBytes: outBuffer.byteLength,
      savingsBytes: decision.savingsBytes,
      savingsPercent: decision.savingsPercent,
      pageOrChapterCount: pageCount,
      keptOriginal: false,
      linearized: false,
      mimeType: "application/vnd.comicbook+zip",
      targetExtension: "cbz",
      notes
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    notes.push(`CBZ optimization failed safely; preserving original (${msg}).`);
    return {
      format: "cbz",
      success: false,
      outputPath: null,
      originalSizeBytes,
      optimizedSizeBytes: originalSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: 0,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/vnd.comicbook+zip",
      targetExtension: "cbz",
      notes,
      errorCode: "CBZ_OPTIMIZATION_FAILED",
      errorMessage: msg
    };
  }
}

// src/lib/compression/coverOptimizer.ts
async function optimizeBookCover(inputBuffer, sourceExtension = "jpg", options = {}) {
  const { maxWidth = 1200, thumbnailWidth = 300, quality = 80 } = options;
  const originalSizeBytes = inputBuffer.byteLength;
  const notes = [];
  if (!inputBuffer || originalSizeBytes === 0) {
    return {
      success: false,
      coverBuffer: inputBuffer,
      coverMimeType: "image/jpeg",
      coverExtension: "jpeg",
      thumbnailBuffer: null,
      thumbnailMimeType: "image/webp",
      originalSizeBytes: 0,
      optimizedSizeBytes: 0,
      thumbnailSizeBytes: 0,
      keptOriginal: true,
      notes: ["Empty cover buffer."]
    };
  }
  const webpResult = await optimizeImageBuffer(inputBuffer, {
    sourceExtension,
    targetFormat: "webp",
    maxWidth,
    quality
  });
  const thumbResult = await optimizeImageBuffer(inputBuffer, {
    sourceExtension,
    targetFormat: "webp",
    maxWidth: thumbnailWidth,
    quality: Math.max(70, quality - 4)
  });
  const useOptimizedCover = webpResult.reencoded && webpResult.buffer.byteLength > 0 && webpResult.buffer.byteLength < originalSizeBytes;
  const finalCoverBuffer = useOptimizedCover ? webpResult.buffer : inputBuffer;
  const finalCoverMime = useOptimizedCover ? webpResult.mimeType : `image/${sourceExtension.replace(/^\./, "") || "jpeg"}`;
  const finalCoverExt = useOptimizedCover ? "webp" : sourceExtension.replace(/^\./, "") || "jpg";
  if (!webpResult.reencoded) {
    notes.push("Sharp/Pillow unavailable; kept original cover without loss.");
  } else if (!useOptimizedCover) {
    notes.push("Original cover was already smaller than WebP output; kept original cover.");
  } else {
    notes.push(`Converted cover to WebP (${originalSizeBytes} -> ${webpResult.buffer.byteLength} bytes).`);
  }
  const finalThumbBuffer = thumbResult.reencoded && thumbResult.buffer.byteLength > 0 ? thumbResult.buffer : null;
  if (finalThumbBuffer) {
    notes.push(`Generated ${thumbnailWidth}px WebP dashboard thumbnail (${finalThumbBuffer.byteLength} bytes).`);
  }
  return {
    success: true,
    coverBuffer: finalCoverBuffer,
    coverMimeType: finalCoverMime,
    coverExtension: finalCoverExt,
    thumbnailBuffer: finalThumbBuffer,
    thumbnailMimeType: "image/webp",
    originalSizeBytes,
    optimizedSizeBytes: finalCoverBuffer.byteLength,
    thumbnailSizeBytes: finalThumbBuffer?.byteLength ?? 0,
    keptOriginal: !useOptimizedCover,
    notes
  };
}

// src/lib/compression/epubOptimizer.ts
import fs8 from "node:fs";
import path8 from "node:path";
import JSZip2 from "jszip";
var MAX_EPUB_ENTRIES = 5e3;
var MAX_EPUB_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;
var IMAGE_EXTENSIONS = /* @__PURE__ */ new Set([".jpg", ".jpeg", ".png", ".webp"]);
var MARKUP_HTML_EXTENSIONS = /* @__PURE__ */ new Set([".html", ".xhtml", ".htm"]);
function inspectEpubZipMimetypeHeader(zipBuffer) {
  if (!zipBuffer || zipBuffer.length < 38) {
    return { valid: false, firstEntryName: null, compressionMethod: null, mimetypeText: null };
  }
  if (zipBuffer.readUInt32LE(0) !== 67324752) {
    return { valid: false, firstEntryName: null, compressionMethod: null, mimetypeText: null };
  }
  const compressionMethod = zipBuffer.readUInt16LE(8);
  const compressedSize = zipBuffer.readUInt32LE(18);
  const fileNameLength = zipBuffer.readUInt16LE(26);
  const extraFieldLength = zipBuffer.readUInt16LE(28);
  const nameStart = 30;
  const nameEnd = nameStart + fileNameLength;
  if (nameEnd > zipBuffer.length) {
    return { valid: false, firstEntryName: null, compressionMethod, mimetypeText: null };
  }
  const firstEntryName = zipBuffer.subarray(nameStart, nameEnd).toString("utf8");
  const dataStart = nameEnd + extraFieldLength;
  const dataEnd = dataStart + compressedSize;
  const mimetypeText = compressionMethod === 0 && dataEnd <= zipBuffer.length ? zipBuffer.subarray(dataStart, dataEnd).toString("utf8") : null;
  return {
    valid: firstEntryName === "mimetype" && compressionMethod === 0 && mimetypeText === "application/epub+zip",
    firstEntryName,
    compressionMethod,
    mimetypeText
  };
}
async function countEpubChapters(zip) {
  const containerEntry = zip.file("META-INF/container.xml");
  let opfPath = null;
  if (containerEntry) {
    const xml = await containerEntry.async("string");
    const match = /full-path\s*=\s*["']([^"']+)["']/i.exec(xml);
    if (match?.[1]) {
      opfPath = assertSafeZipEntryPath(match[1]);
    }
  }
  let chapterCount = 0;
  if (opfPath) {
    const opfEntry = zip.file(opfPath);
    if (opfEntry) {
      const opfXml = await opfEntry.async("string");
      const spineMatches = opfXml.match(/<(?:\w+:)?itemref\b/gi);
      if (spineMatches) chapterCount = spineMatches.length;
    }
  }
  if (chapterCount === 0) {
    zip.forEach((relativePath, file) => {
      if (file.dir) return;
      const ext = path8.posix.extname(relativePath).toLowerCase();
      if (MARKUP_HTML_EXTENSIONS.has(ext)) {
        chapterCount += 1;
      }
    });
  }
  return { chapterCount, opfPath };
}
async function optimizeEpubFile(params) {
  const { inputPath, workDir, originalFileName, options = {} } = params;
  const {
    maxImageWidth = 1600,
    imageQuality = 80,
    convertOpaquePng = true,
    minifyMarkup = true,
    minSavingsRatio = DEFAULT_MIN_SAVINGS_RATIO
  } = options;
  const notes = [];
  if (!fs8.existsSync(inputPath)) {
    return {
      format: "epub",
      success: false,
      outputPath: null,
      originalSizeBytes: 0,
      optimizedSizeBytes: 0,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: 0,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/epub+zip",
      targetExtension: "epub",
      notes: ["Input EPUB file not found."],
      errorCode: "INPUT_MISSING",
      errorMessage: "Input EPUB file not found."
    };
  }
  const originalBuffer = fs8.readFileSync(inputPath);
  const originalSizeBytes = originalBuffer.byteLength;
  try {
    const sourceZip = await JSZip2.loadAsync(originalBuffer);
    const entryNames = Object.keys(sourceZip.files);
    if (entryNames.length > MAX_EPUB_ENTRIES) {
      throw new Error(`EPUB entry count (${entryNames.length}) exceeds limit (${MAX_EPUB_ENTRIES}).`);
    }
    const { chapterCount: originalChapters } = await countEpubChapters(sourceZip);
    if (originalChapters <= 0) {
      throw new Error("EPUB has 0 spine chapters or readable XHTML documents.");
    }
    const outZip = new JSZip2();
    outZip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    let totalUncompressedBytes = 0;
    let imagesOptimized = 0;
    let markupMinified = 0;
    const pathReplacements = /* @__PURE__ */ new Map();
    const textEntries = [];
    const binaryEntries = [];
    for (const rawName of entryNames) {
      const entry = sourceZip.files[rawName];
      if (!entry || entry.dir) continue;
      const safePath = assertSafeZipEntryPath(rawName);
      if (safePath === "mimetype") continue;
      const rawBuf = await entry.async("nodebuffer");
      totalUncompressedBytes += rawBuf.byteLength;
      if (totalUncompressedBytes > MAX_EPUB_UNCOMPRESSED_BYTES) {
        throw new Error("EPUB uncompressed payload exceeds 512MB safety ceiling.");
      }
      const ext = path8.posix.extname(safePath).toLowerCase();
      if (IMAGE_EXTENSIONS.has(ext) && rawBuf.byteLength > 2048) {
        const processed = await optimizeImageBuffer(rawBuf, {
          sourceExtension: ext.slice(1),
          targetFormat: "auto",
          maxWidth: maxImageWidth,
          quality: imageQuality,
          convertOpaquePngTo: convertOpaquePng ? "jpeg" : null
        });
        if (processed.reencoded && processed.buffer.byteLength < rawBuf.byteLength) {
          imagesOptimized += 1;
          const nextExt = `.${processed.extension === "jpeg" ? "jpg" : processed.extension}`;
          if (nextExt !== ext && !safePath.endsWith(nextExt)) {
            const newPath = safePath.slice(0, -ext.length) + nextExt;
            pathReplacements.set(safePath, {
              newRelPath: newPath,
              newMime: processed.mimeType
            });
            binaryEntries.push({ safePath: newPath, content: processed.buffer });
          } else {
            binaryEntries.push({ safePath, content: processed.buffer });
          }
          continue;
        }
      }
      if (minifyMarkup && (MARKUP_HTML_EXTENSIONS.has(ext) || ext === ".css" || ext === ".svg")) {
        const rawText = rawBuf.toString("utf8");
        textEntries.push({ safePath, content: rawText });
        continue;
      }
      if (ext === ".opf") {
        textEntries.push({ safePath, content: rawBuf.toString("utf8") });
        continue;
      }
      binaryEntries.push({ safePath, content: rawBuf });
    }
    for (const item of textEntries) {
      let text = item.content;
      const ext = path8.posix.extname(item.safePath).toLowerCase();
      if (pathReplacements.size > 0) {
        for (const [oldFullPath, repl] of pathReplacements.entries()) {
          const oldBase = path8.posix.basename(oldFullPath);
          const newBase = path8.posix.basename(repl.newRelPath);
          if (oldBase !== newBase && text.includes(oldBase)) {
            text = text.split(oldBase).join(newBase);
            if (ext === ".opf") {
              text = text.replace(
                new RegExp(
                  `(<(?:\\w+:)?item\\b[^>]*href=["'][^"']*${newBase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*media-type=["'])image\\/png(["'])`,
                  "gi"
                ),
                `$1${repl.newMime}$2`
              );
            }
          }
        }
      }
      let finalText = text;
      if (minifyMarkup) {
        if (MARKUP_HTML_EXTENSIONS.has(ext)) {
          finalText = minifyHtmlSafe(text);
        } else if (ext === ".css") {
          finalText = minifyCssSafe(text);
        } else if (ext === ".svg") {
          finalText = minifySvgSafe(text);
        }
        if (finalText.length < text.length) {
          markupMinified += 1;
        } else {
          finalText = text;
        }
      }
      outZip.file(item.safePath, finalText, {
        compression: "DEFLATE",
        compressionOptions: { level: 9 }
      });
    }
    for (const bin of binaryEntries) {
      outZip.file(bin.safePath, bin.content, {
        compression: "DEFLATE",
        compressionOptions: { level: 9 }
      });
    }
    const optimizedBuffer = await outZip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 9 }
    });
    const headerCheck = inspectEpubZipMimetypeHeader(optimizedBuffer);
    if (!headerCheck.valid) {
      throw new Error(
        `Repackaged EPUB failed OCF mimetype header check (first=${headerCheck.firstEntryName}, method=${headerCheck.compressionMethod}).`
      );
    }
    const verifyZip = await JSZip2.loadAsync(optimizedBuffer);
    const { chapterCount: outChapters } = await countEpubChapters(verifyZip);
    if (outChapters < originalChapters) {
      throw new Error(`EPUB chapter count mismatch (${outChapters} vs original ${originalChapters}).`);
    }
    const optimizedSizeBytes = optimizedBuffer.byteLength;
    const decision = evaluateAtomicReplacement({
      originalSizeBytes,
      optimizedSizeBytes,
      pageOrChapterCount: outChapters,
      minSavingsRatio
    });
    if (!decision.shouldReplace) {
      notes.push(`Kept original EPUB (${decision.reason}: ${decision.savingsPercent}% change).`);
      return {
        format: "epub",
        success: true,
        outputPath: null,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        savingsBytes: 0,
        savingsPercent: 0,
        pageOrChapterCount: originalChapters,
        keptOriginal: true,
        linearized: false,
        mimeType: "application/epub+zip",
        targetExtension: "epub",
        notes
      };
    }
    const outputPath = resolveConstrainedPath(
      workDir,
      buildOptimizedFilename(originalFileName, "epub")
    );
    fs8.writeFileSync(outputPath, optimizedBuffer, { mode: 384 });
    notes.push(
      `EPUB optimized (${imagesOptimized} images compressed, ${markupMinified} HTML/CSS/SVG files minified, mimetype stored uncompressed as entry #0, -${decision.savingsPercent}%).`
    );
    return {
      format: "epub",
      success: true,
      outputPath,
      originalSizeBytes,
      optimizedSizeBytes,
      savingsBytes: decision.savingsBytes,
      savingsPercent: decision.savingsPercent,
      pageOrChapterCount: outChapters,
      keptOriginal: false,
      linearized: false,
      mimeType: "application/epub+zip",
      targetExtension: "epub",
      notes
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    notes.push(`EPUB optimization failed safely; preserving original (${msg}).`);
    return {
      format: "epub",
      success: false,
      outputPath: null,
      originalSizeBytes,
      optimizedSizeBytes: originalSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: 0,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/epub+zip",
      targetExtension: "epub",
      notes,
      errorCode: "EPUB_OPTIMIZATION_FAILED",
      errorMessage: msg
    };
  }
}

// src/lib/compression/pdfOptimizer.ts
import { execFile as execFile5 } from "node:child_process";
import fs9 from "node:fs";
import { promisify as promisify5 } from "node:util";
var execFileAsync5 = promisify5(execFile5);
var cachedGsBin;
var cachedGsVersion = null;
var cachedQpdfBin;
async function probeGhostscript() {
  if (cachedGsBin !== void 0) {
    return { available: Boolean(cachedGsBin), bin: cachedGsBin, version: cachedGsVersion };
  }
  const candidate = process.env.GS_BIN?.trim() || "gs";
  try {
    const { stdout } = await execFileAsync5(candidate, ["--version"], { timeout: 3e3 });
    cachedGsBin = candidate;
    cachedGsVersion = stdout.trim() || "installed";
  } catch {
    cachedGsBin = null;
    cachedGsVersion = null;
  }
  return { available: Boolean(cachedGsBin), bin: cachedGsBin, version: cachedGsVersion };
}
async function probeQpdf() {
  if (cachedQpdfBin !== void 0) {
    return { available: Boolean(cachedQpdfBin), bin: cachedQpdfBin };
  }
  const candidate = process.env.QPDF_BIN?.trim() || "qpdf";
  try {
    await execFileAsync5(candidate, ["--version"], { timeout: 3e3 });
    cachedQpdfBin = candidate;
  } catch {
    cachedQpdfBin = null;
  }
  return { available: Boolean(cachedQpdfBin), bin: cachedQpdfBin };
}
async function countPdfPagesVerified(filePath) {
  if (!fs9.existsSync(filePath)) return 0;
  const bytes = new Uint8Array(fs9.readFileSync(filePath));
  if (!hasPdfMagicSignature(bytes)) return 0;
  const qpdf = await probeQpdf();
  if (qpdf.available && qpdf.bin) {
    try {
      const { stdout } = await execFileAsync5(qpdf.bin, ["--show-npages", filePath], { timeout: 15e3 });
      const n = Number.parseInt(stdout.trim(), 10);
      if (Number.isFinite(n) && n > 0) return n;
    } catch {
    }
  }
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({
      data: bytes,
      disableFontFace: true,
      useSystemFonts: true,
      verbosity: 0
    });
    const doc = await task.promise;
    const count = doc.numPages;
    await doc.destroy();
    return Number.isFinite(count) ? count : 0;
  } catch {
    return 0;
  }
}
async function optimizePdfFile(params) {
  const { inputPath, workDir, originalFileName, options = {} } = params;
  const {
    colorDpi = 150,
    grayDpi = 150,
    monoDpi = 300,
    jpegQuality = 78,
    linearize = true,
    timeoutMs = DEFAULT_OPTIMIZATION_TIMEOUT_MS,
    minSavingsRatio = DEFAULT_MIN_SAVINGS_RATIO
  } = options;
  const notes = [];
  if (!fs9.existsSync(inputPath)) {
    return {
      format: "pdf",
      success: false,
      outputPath: null,
      originalSizeBytes: 0,
      optimizedSizeBytes: 0,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: 0,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/pdf",
      targetExtension: "pdf",
      notes: ["Input PDF file not found."],
      errorCode: "INPUT_MISSING",
      errorMessage: "Input PDF file not found."
    };
  }
  const originalSizeBytes = fs9.statSync(inputPath).size;
  const originalPages = await countPdfPagesVerified(inputPath);
  if (originalPages <= 0) {
    return {
      format: "pdf",
      success: false,
      outputPath: null,
      originalSizeBytes,
      optimizedSizeBytes: originalSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: 0,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/pdf",
      targetExtension: "pdf",
      notes: ["Original PDF has invalid header or 0 readable pages; kept original untouched."],
      errorCode: "PDF_INVALID_INPUT",
      errorMessage: "Original PDF failed integrity pre-check."
    };
  }
  const gs = await probeGhostscript();
  const qpdf = await probeQpdf();
  if (!gs.available || !gs.bin) {
    notes.push("Ghostscript binary not available; preserved original PDF.");
    return {
      format: "pdf",
      success: true,
      outputPath: null,
      originalSizeBytes,
      optimizedSizeBytes: originalSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: originalPages,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/pdf",
      targetExtension: "pdf",
      notes
    };
  }
  const targetName = buildOptimizedFilename(originalFileName, "pdf");
  const gsOutputPath = resolveConstrainedPath(workDir, `gs_${targetName}`);
  const finalOutputPath = resolveConstrainedPath(workDir, targetName);
  let linearized = false;
  try {
    const pdfMarkPostScript = [
      "[ /PageMode /UseOutlines /DOCINFO pdfmark"
    ].join("\n");
    const pdfMarkPath = resolveConstrainedPath(workDir, `strip_${Date.now()}.ps`);
    fs9.writeFileSync(pdfMarkPath, pdfMarkPostScript, "utf8");
    const gsArgs = [
      "-sDEVICE=pdfwrite",
      "-dCompatibilityLevel=1.5",
      "-dPDFSETTINGS=/ebook",
      "-dNOPAUSE",
      "-dQUIET",
      "-dBATCH",
      "-dSAFER",
      "-dDetectDuplicateImages=true",
      "-dCompressFonts=true",
      "-dSubsetFonts=true",
      "-dDownsampleColorImages=true",
      "-dColorImageDownsampleType=/Bicubic",
      `-dColorImageResolution=${Math.max(72, Math.min(300, colorDpi))}`,
      "-dDownsampleGrayImages=true",
      "-dGrayImageDownsampleType=/Bicubic",
      `-dGrayImageResolution=${Math.max(72, Math.min(300, grayDpi))}`,
      "-dDownsampleMonoImages=true",
      "-dMonoImageDownsampleType=/Bicubic",
      `-dMonoImageResolution=${Math.max(150, Math.min(600, monoDpi))}`,
      "-dAutoFilterColorImages=false",
      "-dColorImageFilter=/DCTEncode",
      `-dJPEGQ=${Math.max(50, Math.min(92, jpegQuality))}`,
      "-dAutoFilterGrayImages=false",
      "-dGrayImageFilter=/DCTEncode",
      "-dPassThroughJPEGImages=false",
      "-dCannotEmbedFontPolicy=/Warning",
      "-dUseCropBox",
      `-sOutputFile=${gsOutputPath}`,
      inputPath,
      pdfMarkPath
    ];
    await execFileAsync5(gs.bin, gsArgs, {
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024
    });
    try {
      if (fs9.existsSync(pdfMarkPath)) fs9.unlinkSync(pdfMarkPath);
    } catch {
    }
    if (!fs9.existsSync(gsOutputPath) || fs9.statSync(gsOutputPath).size <= 0) {
      throw new Error("Ghostscript produced an empty output file.");
    }
    if (linearize && qpdf.available && qpdf.bin) {
      try {
        await execFileAsync5(
          qpdf.bin,
          ["--linearize", "--object-streams=generate", "--recompress-flate", gsOutputPath, finalOutputPath],
          { timeout: Math.min(6e4, timeoutMs) }
        );
        await execFileAsync5(qpdf.bin, ["--check", finalOutputPath], { timeout: 2e4 });
        linearized = true;
        notes.push("Applied qpdf Fast Web View linearization and stream recompression.");
      } catch (qpdfErr) {
        notes.push(`qpdf linearization skipped: ${qpdfErr instanceof Error ? qpdfErr.message : String(qpdfErr)}`);
        fs9.copyFileSync(gsOutputPath, finalOutputPath);
      }
    } else {
      fs9.copyFileSync(gsOutputPath, finalOutputPath);
      notes.push("qpdf not installed; Ghostscript compressed PDF without linearization.");
    }
    const optimizedSizeBytes = fs9.statSync(finalOutputPath).size;
    const outputPages = await countPdfPagesVerified(finalOutputPath);
    if (outputPages < originalPages) {
      throw new Error(`Page count mismatch after optimization (${outputPages} vs original ${originalPages}).`);
    }
    const decision = evaluateAtomicReplacement({
      originalSizeBytes,
      optimizedSizeBytes,
      pageOrChapterCount: outputPages,
      minSavingsRatio
    });
    if (!decision.shouldReplace) {
      notes.push(`Kept original PDF (${decision.reason}: ${decision.savingsPercent}% change).`);
      try {
        if (fs9.existsSync(finalOutputPath)) fs9.unlinkSync(finalOutputPath);
      } catch {
      }
      return {
        format: "pdf",
        success: true,
        outputPath: null,
        originalSizeBytes,
        optimizedSizeBytes: originalSizeBytes,
        savingsBytes: 0,
        savingsPercent: 0,
        pageOrChapterCount: originalPages,
        keptOriginal: true,
        linearized: false,
        mimeType: "application/pdf",
        targetExtension: "pdf",
        notes
      };
    }
    notes.push(
      `PDF optimized: ${originalSizeBytes} -> ${optimizedSizeBytes} bytes (-${decision.savingsPercent}%, ${outputPages} pages verified).`
    );
    return {
      format: "pdf",
      success: true,
      outputPath: finalOutputPath,
      originalSizeBytes,
      optimizedSizeBytes,
      savingsBytes: decision.savingsBytes,
      savingsPercent: decision.savingsPercent,
      pageOrChapterCount: outputPages,
      keptOriginal: false,
      linearized,
      mimeType: "application/pdf",
      targetExtension: "pdf",
      notes
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    notes.push(`PDF optimization failed safely; preserving original (${msg}).`);
    try {
      if (fs9.existsSync(finalOutputPath)) fs9.unlinkSync(finalOutputPath);
    } catch {
    }
    return {
      format: "pdf",
      success: false,
      outputPath: null,
      originalSizeBytes,
      optimizedSizeBytes: originalSizeBytes,
      savingsBytes: 0,
      savingsPercent: 0,
      pageOrChapterCount: originalPages,
      keptOriginal: true,
      linearized: false,
      mimeType: "application/pdf",
      targetExtension: "pdf",
      notes,
      errorCode: "PDF_OPTIMIZATION_FAILED",
      errorMessage: msg
    };
  } finally {
    try {
      if (fs9.existsSync(gsOutputPath)) fs9.unlinkSync(gsOutputPath);
    } catch {
    }
  }
}

// src/lib/compression/queueAdapter.ts
var DEFAULT_QUEUE_NAME = "shaverse-book-compression";
async function createCompressionQueueAdapter(params) {
  const concurrency = Math.max(1, Math.min(8, params.concurrency ?? 2));
  const redisUrl = process.env.REDIS_URL?.trim();
  if (redisUrl) {
    try {
      const bullName = "bullmq";
      const ioredisName = "ioredis";
      const [{ Queue, Worker }, { default: Redis }] = await Promise.all([
        import(
          /* @vite-ignore */
          bullName
        ),
        import(
          /* @vite-ignore */
          ioredisName
        )
      ]);
      const connection = new Redis(redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false
      });
      const queue = new Queue(DEFAULT_QUEUE_NAME, { connection });
      const worker = new Worker(
        DEFAULT_QUEUE_NAME,
        async (job) => {
          await params.processor(job.data, {
            jobId: String(job.id || ""),
            timeoutMs: 18e4,
            maxRetries: 2
          });
        },
        {
          connection,
          concurrency
        }
      );
      return {
        backend: "bullmq-redis",
        isRedisBacked: () => true,
        async enqueue(payload, opts) {
          await queue.add("optimize-book", payload, {
            jobId: opts.jobId,
            attempts: opts.maxRetries + 1,
            backoff: { type: "exponential", delay: 2e3 },
            removeOnComplete: 200,
            removeOnFail: 200
          });
        },
        async close() {
          await worker.close();
          await queue.close();
          await connection.quit();
        }
      };
    } catch {
    }
  }
  let active = 0;
  const pending = [];
  const acquire = () => new Promise((resolve) => {
    if (active < concurrency) {
      active += 1;
      resolve();
      return;
    }
    pending.push(() => {
      active += 1;
      resolve();
    });
  });
  const release = () => {
    active = Math.max(0, active - 1);
    const next = pending.shift();
    if (next) next();
  };
  return {
    backend: "memory-pool",
    isRedisBacked: () => false,
    async enqueue(payload, opts) {
      queueMicrotask(() => {
        void (async () => {
          await acquire();
          try {
            let attempt = 0;
            while (attempt <= opts.maxRetries) {
              try {
                await Promise.race([
                  params.processor(payload, opts),
                  new Promise(
                    (_, reject) => setTimeout(() => reject(new Error(`Optimization timed out after ${opts.timeoutMs}ms`)), opts.timeoutMs)
                  )
                ]);
                return;
              } catch (err) {
                attempt += 1;
                if (attempt > opts.maxRetries) {
                  throw err;
                }
                await new Promise((r) => setTimeout(r, 750 * attempt));
              }
            }
          } catch {
          } finally {
            release();
          }
        })();
      });
    },
    async close() {
      pending.length = 0;
    }
  };
}

// src/lib/compression/optimizationManager.ts
var BookOptimizationManager = class {
  supabaseUrl;
  supabaseAnonKey;
  supabaseSecretKey;
  allowLoopbackOrigins;
  storage;
  jobs = /* @__PURE__ */ new Map();
  jobsByBook = /* @__PURE__ */ new Map();
  queuePromise = null;
  concurrency;
  constructor(config) {
    this.supabaseUrl = (config?.supabaseUrl || "").replace(/\/+$/, "");
    this.supabaseAnonKey = config?.supabaseAnonKey || "";
    this.supabaseSecretKey = config?.supabaseSecretKey || "";
    this.allowLoopbackOrigins = config?.allowLoopbackOrigins;
    const envConcurrency = Number(process.env.BOOK_OPT_CONCURRENCY || 2);
    this.concurrency = Number.isFinite(envConcurrency) ? Math.max(1, Math.min(8, config?.concurrency ?? envConcurrency)) : 2;
    this.storage = config?.storageService || new PdfStorageService({
      supabaseUrl: this.supabaseUrl,
      supabaseAnonKey: this.supabaseAnonKey,
      supabaseSecretKey: this.supabaseSecretKey
    });
  }
  get hasSupabase() {
    return Boolean(this.supabaseUrl && (this.supabaseSecretKey || this.supabaseAnonKey));
  }
  headers(userToken, contentType = "application/json") {
    const apiKey = this.supabaseSecretKey || this.supabaseAnonKey;
    const bearer = this.supabaseSecretKey || userToken || this.supabaseAnonKey;
    return {
      "Content-Type": contentType,
      apikey: apiKey,
      Authorization: `Bearer ${bearer}`
    };
  }
  async getQueue() {
    if (!this.queuePromise) {
      this.queuePromise = createCompressionQueueAdapter({
        concurrency: this.concurrency,
        processor: async (payload) => {
          await this.executeJob(payload.jobId, payload.input);
        }
      });
    }
    return this.queuePromise;
  }
  async getCapabilities() {
    const [gs, qpdf, imgs, sevenZip, queue] = await Promise.all([
      probeGhostscript(),
      probeQpdf(),
      detectImageCapabilities(),
      probeSevenZip(),
      this.getQueue()
    ]);
    return {
      ghostscript: gs.available,
      ghostscriptVersion: gs.version,
      qpdf: qpdf.available,
      sharp: imgs.sharp,
      pillow: imgs.pillow,
      jszip: true,
      redisBullMq: queue.isRedisBacked(),
      sevenZipOrUnrar: Boolean(sevenZip)
    };
  }
  getJob(jobId) {
    return this.jobs.get(jobId) ?? null;
  }
  getLatestJobForBook(bookId) {
    const id = this.jobsByBook.get(bookId);
    return id ? this.jobs.get(id) ?? null : null;
  }
  async persistJob(job, userToken) {
    if (!this.hasSupabase) return;
    try {
      await fetch(`${this.supabaseUrl}/rest/v1/book_optimization_jobs`, {
        method: "POST",
        headers: {
          ...this.headers(userToken),
          Prefer: "resolution=merge-duplicates"
        },
        body: JSON.stringify({
          id: job.jobId,
          book_id: job.bookId,
          requested_by: job.requestedBy,
          format: job.format,
          status: job.status,
          stage: job.stage,
          source_sha256: job.sourceSha256,
          optimized_sha256: job.optimizedSha256,
          temp_object_path: job.tempObjectPath,
          target_object_path: job.targetObjectPath,
          cover_object_path: job.coverObjectPath,
          thumbnail_object_path: job.thumbnailObjectPath,
          thumbnail_url: job.thumbnailUrl,
          original_size_bytes: job.originalSizeBytes || null,
          optimized_size_bytes: job.optimizedSizeBytes || null,
          savings_bytes: job.savingsBytes,
          savings_percent: job.savingsPercent,
          kept_original: job.keptOriginal,
          deduplicated: job.deduplicated,
          page_or_chapter_count: job.pageOrChapterCount || null,
          linearized: job.linearized,
          duration_ms: job.durationMs || null,
          error_code: job.errorCode ?? null,
          error_message: job.errorMessage ?? null,
          completed_at: job.completedAt ?? null
        })
      });
    } catch {
    }
  }
  async updateBookOptimizationColumns(bookId, patch, userToken) {
    if (!this.hasSupabase) return false;
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/rest/v1/books?id=eq.${encodeURIComponent(bookId)}`,
        {
          method: "PATCH",
          headers: this.headers(userToken),
          body: JSON.stringify(patch)
        }
      );
      if (resp.ok) return true;
      const safeFallback = {};
      if (typeof patch.book_url === "string") safeFallback.book_url = patch.book_url;
      if (typeof patch.cover_url === "string") safeFallback.cover_url = patch.cover_url;
      if (typeof patch.pages === "number" && patch.pages > 0) safeFallback.pages = patch.pages;
      if (Object.keys(safeFallback).length > 0) {
        const fbResp = await fetch(
          `${this.supabaseUrl}/rest/v1/books?id=eq.${encodeURIComponent(bookId)}`,
          {
            method: "PATCH",
            headers: this.headers(userToken),
            body: JSON.stringify(safeFallback)
          }
        );
        return fbResp.ok;
      }
      return false;
    } catch {
      return false;
    }
  }
  async uploadObjectToBooksBucket(params) {
    const cleanPath = sanitizeStorageObjectPath(params.objectPath);
    const encoded = cleanPath.split("/").map((s) => encodeURIComponent(s)).join("/");
    const apiKey = this.supabaseSecretKey || this.supabaseAnonKey;
    const bearer = this.supabaseSecretKey || params.userToken || this.supabaseAnonKey;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9e4);
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/storage/v1/object/${ORIGINAL_BOOKS_BUCKET}/${encoded}`,
        {
          method: "POST",
          headers: {
            apikey: apiKey,
            Authorization: `Bearer ${bearer}`,
            "Content-Type": params.contentType,
            "x-upsert": "true"
          },
          body: Buffer.from(params.bytes),
          signal: controller.signal
        }
      );
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => "");
        throw new Error(`Storage upload failed (${resp.status}): ${errBody.slice(0, 160)}`);
      }
      return `${this.supabaseUrl}/storage/v1/object/public/${ORIGINAL_BOOKS_BUCKET}/${encoded}`;
    } finally {
      clearTimeout(timer);
    }
  }
  async downloadStorageOrSourceBytes(params) {
    const { objectPath, sourceUrl, userToken } = params;
    let targetUrl = null;
    let resolvedObjectPath = objectPath ? sanitizeStorageObjectPath(objectPath) : null;
    if (!resolvedObjectPath && sourceUrl) {
      const parsed = this.storage.parseStorageObjectRef(sourceUrl);
      if (parsed && parsed.bucket === ORIGINAL_BOOKS_BUCKET) {
        resolvedObjectPath = parsed.objectPath;
      }
    }
    if (resolvedObjectPath && this.hasSupabase) {
      const signed = await this.storage.createSignedUrl({
        bucket: ORIGINAL_BOOKS_BUCKET,
        objectPath: resolvedObjectPath,
        expiresInSeconds: 600,
        userToken
      });
      if (signed) {
        targetUrl = signed;
      } else {
        const encoded = resolvedObjectPath.split("/").map((s) => encodeURIComponent(s)).join("/");
        targetUrl = `${this.supabaseUrl}/storage/v1/object/public/${ORIGINAL_BOOKS_BUCKET}/${encoded}`;
      }
    } else if (sourceUrl) {
      assertSafePdfSourceUrl(sourceUrl, { allowLoopbackOrigins: this.allowLoopbackOrigins });
      targetUrl = sourceUrl;
    }
    if (!targetUrl) {
      throw new Error("Missing source file reference for optimization.");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9e4);
    try {
      const resp = await fetch(targetUrl, { signal: controller.signal });
      if (!resp.ok) {
        throw new Error(`Failed to fetch source asset (${resp.status}).`);
      }
      const arrBuf = await resp.arrayBuffer();
      if (arrBuf.byteLength > MAX_OPTIMIZABLE_FILE_BYTES) {
        throw new Error("Source file exceeds 200MB optimization ceiling.");
      }
      return { buffer: Buffer.from(arrBuf), resolvedObjectPath };
    } finally {
      clearTimeout(timer);
    }
  }
  async lookupExistingBlobBySha256(sha2562, userToken) {
    if (!this.hasSupabase || !sha2562) return null;
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/rest/v1/book_storage_blobs?sha256=eq.${encodeURIComponent(sha2562)}&limit=1`,
        { headers: this.headers(userToken) }
      );
      if (!resp.ok) return null;
      const rows = await resp.json();
      return rows[0] ?? null;
    } catch {
      return null;
    }
  }
  async registerOrClaimBlob(params) {
    if (!this.hasSupabase) {
      return { publicUrl: params.publicUrl, objectPath: params.objectPath, reused: false };
    }
    try {
      const resp = await fetch(`${this.supabaseUrl}/rest/v1/rpc/claim_or_register_book_blob`, {
        method: "POST",
        headers: this.headers(params.userToken),
        body: JSON.stringify({
          p_sha256: params.sha256,
          p_bucket: ORIGINAL_BOOKS_BUCKET,
          p_object_path: params.objectPath,
          p_public_url: params.publicUrl,
          p_mime_type: params.mimeType,
          p_format: params.format,
          p_size_bytes: params.sizeBytes
        })
      });
      if (resp.ok) {
        const rows = await resp.json();
        if (rows[0]) {
          return {
            publicUrl: rows[0].public_url,
            objectPath: rows[0].object_path,
            reused: Boolean(rows[0].reused)
          };
        }
      }
    } catch {
    }
    return { publicUrl: params.publicUrl, objectPath: params.objectPath, reused: false };
  }
  async countBlobReferencesOnBooks(objectPath, excludeBookId, userToken) {
    if (!this.hasSupabase || !objectPath) return 0;
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/rest/v1/books?id=neq.${encodeURIComponent(excludeBookId)}&book_url=ilike.*${encodeURIComponent(objectPath)}*&select=id`,
        { headers: this.headers(userToken) }
      );
      if (!resp.ok) return 0;
      const rows = await resp.json();
      return Array.isArray(rows) ? rows.length : 0;
    } catch {
      return 1;
    }
  }
  async enqueueOptimization(input) {
    const jobId = crypto10.randomUUID();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const guessedFormat = input.formatHint || detectBookFormat({ fileName: input.fileName || input.tempObjectPath || input.sourceUrl }) || "pdf";
    const job = {
      jobId,
      bookId: input.bookId,
      requestedBy: input.userId,
      format: guessedFormat,
      status: "PENDING",
      stage: "queued",
      sourceSha256: null,
      optimizedSha256: null,
      tempObjectPath: input.tempObjectPath ?? null,
      targetObjectPath: null,
      coverObjectPath: null,
      thumbnailObjectPath: null,
      thumbnailUrl: null,
      originalSizeBytes: 0,
      optimizedSizeBytes: 0,
      savingsBytes: 0,
      savingsPercent: 0,
      keptOriginal: false,
      deduplicated: false,
      pageOrChapterCount: 0,
      linearized: false,
      durationMs: 0,
      createdAt: now,
      updatedAt: now
    };
    this.jobs.set(jobId, job);
    this.jobsByBook.set(input.bookId, jobId);
    void this.persistJob(job, input.userToken);
    void this.updateBookOptimizationColumns(
      input.bookId,
      { optimization_status: "PENDING", optimization_error: null },
      input.userToken
    );
    if (input.waitForCompletion) {
      await this.executeJob(jobId, input);
      return this.jobs.get(jobId) || job;
    }
    const queue = await this.getQueue();
    await queue.enqueue(
      { jobId, input },
      {
        jobId,
        timeoutMs: input.timeoutMs ?? DEFAULT_OPTIMIZATION_TIMEOUT_MS,
        maxRetries: 2
      }
    );
    return job;
  }
  async executeJob(jobId, input) {
    const startedAt = Date.now();
    const job = this.jobs.get(jobId);
    if (!job) return;
    const workDir = fs10.mkdtempSync(path9.join(os4.tmpdir(), `sv-opt-${jobId.slice(0, 8)}-`));
    const saveProgress = async () => {
      job.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
      job.durationMs = Date.now() - startedAt;
      await this.persistJob(job, input.userToken);
    };
    try {
      job.status = "OPTIMIZING";
      job.stage = "downloading";
      await saveProgress();
      await this.updateBookOptimizationColumns(
        input.bookId,
        { optimization_status: "OPTIMIZING" },
        input.userToken
      );
      const coverUpdatePatch = {};
      if (input.coverUrl) {
        try {
          const coverFetched = await this.downloadStorageOrSourceBytes({
            sourceUrl: input.coverUrl,
            userToken: input.userToken
          });
          const coverExt = path9.extname(input.coverUrl.split("?")[0]).replace(/^\./, "") || "jpg";
          const coverResult = await optimizeBookCover(coverFetched.buffer, coverExt);
          if (coverResult.success) {
            const paths = buildCoverStoragePaths(input.userId, `${input.bookId.slice(0, 8)}_${Date.now()}`);
            if (!coverResult.keptOriginal) {
              const newCoverUrl = await this.uploadObjectToBooksBucket({
                objectPath: paths.coverObjectPath,
                bytes: coverResult.coverBuffer,
                contentType: coverResult.coverMimeType,
                userToken: input.userToken
              });
              coverUpdatePatch.cover_url = newCoverUrl;
              job.coverObjectPath = paths.coverObjectPath;
            }
            if (coverResult.thumbnailBuffer) {
              const thumbUrl = await this.uploadObjectToBooksBucket({
                objectPath: paths.thumbnailObjectPath,
                bytes: coverResult.thumbnailBuffer,
                contentType: coverResult.thumbnailMimeType,
                userToken: input.userToken
              });
              coverUpdatePatch.cover_thumbnail_url = thumbUrl;
              job.thumbnailObjectPath = paths.thumbnailObjectPath;
              job.thumbnailUrl = thumbUrl;
            }
          }
        } catch {
        }
      }
      if (input.formatHint === "cover" && !input.tempObjectPath && !input.sourceUrl) {
        if (Object.keys(coverUpdatePatch).length > 0) {
          await this.updateBookOptimizationColumns(
            input.bookId,
            { ...coverUpdatePatch, optimization_status: "COMPLETED", optimized_at: (/* @__PURE__ */ new Date()).toISOString() },
            input.userToken
          );
        }
        job.status = "COMPLETED";
        job.stage = "completed";
        job.completedAt = (/* @__PURE__ */ new Date()).toISOString();
        await saveProgress();
        return;
      }
      const downloaded = await this.downloadStorageOrSourceBytes({
        objectPath: input.tempObjectPath,
        sourceUrl: input.sourceUrl,
        userToken: input.userToken
      });
      const originalName = input.fileName || path9.basename((downloaded.resolvedObjectPath || input.sourceUrl || "book.pdf").split("?")[0]);
      const format = input.formatHint || detectBookFormat({
        fileName: originalName,
        magicBytes: downloaded.buffer.subarray(0, 1024)
      });
      if (!format || format === "cover") {
        throw new Error(`Unsupported book file format for "${originalName}".`);
      }
      job.format = format;
      job.originalSizeBytes = downloaded.buffer.byteLength;
      const rawInputPath = resolveConstrainedPath(workDir, originalName);
      fs10.writeFileSync(rawInputPath, downloaded.buffer, { mode: 384 });
      job.stage = "hashing";
      await saveProgress();
      const sourceSha = await sha256File(rawInputPath);
      job.sourceSha256 = sourceSha;
      job.stage = "deduplicating";
      await saveProgress();
      const existingRawBlob = await this.lookupExistingBlobBySha256(sourceSha, input.userToken);
      if (existingRawBlob) {
        await this.registerOrClaimBlob({
          sha256: sourceSha,
          objectPath: existingRawBlob.object_path,
          publicUrl: existingRawBlob.public_url,
          mimeType: "application/octet-stream",
          format,
          sizeBytes: existingRawBlob.size_bytes,
          userToken: input.userToken
        });
        const committed2 = await this.updateBookOptimizationColumns(
          input.bookId,
          {
            ...coverUpdatePatch,
            book_url: existingRawBlob.public_url,
            storage_blob_sha256: sourceSha,
            original_size_bytes: job.originalSizeBytes,
            optimized_size_bytes: existingRawBlob.size_bytes,
            storage_saved_bytes: job.originalSizeBytes,
            optimization_status: "COMPLETED",
            optimized_at: (/* @__PURE__ */ new Date()).toISOString(),
            optimization_error: null
          },
          input.userToken
        );
        if (committed2 && downloaded.resolvedObjectPath && downloaded.resolvedObjectPath.includes("temp_uploads/")) {
          await this.storage.deleteArtifacts([downloaded.resolvedObjectPath], input.userToken, ORIGINAL_BOOKS_BUCKET);
        }
        job.deduplicated = true;
        job.targetObjectPath = existingRawBlob.object_path;
        job.optimizedSha256 = sourceSha;
        job.optimizedSizeBytes = existingRawBlob.size_bytes;
        job.savingsBytes = job.originalSizeBytes;
        job.savingsPercent = 100;
        job.status = "COMPLETED";
        job.stage = "completed";
        job.completedAt = (/* @__PURE__ */ new Date()).toISOString();
        await saveProgress();
        return;
      }
      job.stage = "optimizing";
      await saveProgress();
      let optResult;
      const optOpts = {
        minSavingsRatio: input.minSavingsRatio ?? DEFAULT_MIN_SAVINGS_RATIO,
        timeoutMs: input.timeoutMs ?? DEFAULT_OPTIMIZATION_TIMEOUT_MS
      };
      if (format === "pdf") {
        optResult = await optimizePdfFile({
          inputPath: rawInputPath,
          workDir,
          originalFileName: originalName,
          options: optOpts
        });
      } else if (format === "epub") {
        optResult = await optimizeEpubFile({
          inputPath: rawInputPath,
          workDir,
          originalFileName: originalName,
          options: optOpts
        });
      } else {
        optResult = await optimizeComicArchiveFile({
          inputPath: rawInputPath,
          workDir,
          originalFileName: originalName,
          format,
          options: optOpts
        });
      }
      job.stage = "verifying";
      job.pageOrChapterCount = optResult.pageOrChapterCount;
      job.linearized = optResult.linearized;
      job.keptOriginal = optResult.keptOriginal;
      await saveProgress();
      if (!optResult.success) {
        const failure = new Error(optResult.errorMessage || "Format optimization verification failed.");
        failure.code = optResult.errorCode || "OPTIMIZATION_FAILED";
        throw failure;
      }
      job.stage = "committing";
      await saveProgress();
      let finalBytes;
      let finalTargetPath;
      let finalSha;
      const finalMime = optResult.mimeType;
      if (!optResult.keptOriginal && optResult.outputPath && fs10.existsSync(optResult.outputPath)) {
        finalBytes = fs10.readFileSync(optResult.outputPath);
        finalSha = sha256Buffer(finalBytes);
        finalTargetPath = buildOptimizedStoragePath(
          input.userId,
          originalName,
          optResult.targetExtension
        );
      } else {
        finalBytes = downloaded.buffer;
        finalSha = sourceSha;
        if (downloaded.resolvedObjectPath && !downloaded.resolvedObjectPath.includes("temp_uploads/")) {
          finalTargetPath = downloaded.resolvedObjectPath;
        } else {
          finalTargetPath = `${input.userId}/files/${Date.now()}_${path9.basename(rawInputPath).replace(/[^a-zA-Z0-9._-]/g, "_")}`;
        }
      }
      const existingOptimizedBlob = await this.lookupExistingBlobBySha256(finalSha, input.userToken);
      let finalPublicUrl;
      if (existingOptimizedBlob) {
        finalPublicUrl = existingOptimizedBlob.public_url;
        finalTargetPath = existingOptimizedBlob.object_path;
        job.deduplicated = true;
      } else {
        const shouldUploadNewObject = !downloaded.resolvedObjectPath || finalTargetPath !== downloaded.resolvedObjectPath;
        if (shouldUploadNewObject) {
          finalPublicUrl = await this.uploadObjectToBooksBucket({
            objectPath: finalTargetPath,
            bytes: finalBytes,
            contentType: finalMime,
            userToken: input.userToken
          });
        } else {
          const encoded = finalTargetPath.split("/").map((s) => encodeURIComponent(s)).join("/");
          finalPublicUrl = `${this.supabaseUrl}/storage/v1/object/public/${ORIGINAL_BOOKS_BUCKET}/${encoded}`;
        }
      }
      await this.registerOrClaimBlob({
        sha256: finalSha,
        objectPath: finalTargetPath,
        publicUrl: finalPublicUrl,
        mimeType: finalMime,
        format,
        sizeBytes: finalBytes.byteLength,
        userToken: input.userToken
      });
      const savedBytes = Math.max(0, job.originalSizeBytes - finalBytes.byteLength);
      const savedPct = job.originalSizeBytes > 0 ? Number((savedBytes / job.originalSizeBytes * 100).toFixed(2)) : 0;
      const committed = await this.updateBookOptimizationColumns(
        input.bookId,
        {
          ...coverUpdatePatch,
          book_url: finalPublicUrl,
          pages: optResult.pageOrChapterCount > 0 ? optResult.pageOrChapterCount : void 0,
          storage_blob_sha256: finalSha,
          original_size_bytes: job.originalSizeBytes,
          optimized_size_bytes: finalBytes.byteLength,
          storage_saved_bytes: savedBytes,
          optimization_status: "COMPLETED",
          optimized_at: (/* @__PURE__ */ new Date()).toISOString(),
          optimization_error: null
        },
        input.userToken
      );
      job.stage = "cleaning_temp";
      await saveProgress();
      if (committed && downloaded.resolvedObjectPath && downloaded.resolvedObjectPath !== finalTargetPath) {
        const externalRefs = await this.countBlobReferencesOnBooks(
          downloaded.resolvedObjectPath,
          input.bookId,
          input.userToken
        );
        if (externalRefs === 0) {
          await this.storage.deleteArtifacts(
            [downloaded.resolvedObjectPath],
            input.userToken,
            ORIGINAL_BOOKS_BUCKET
          );
        }
      }
      job.targetObjectPath = finalTargetPath;
      job.optimizedSha256 = finalSha;
      job.optimizedSizeBytes = finalBytes.byteLength;
      job.savingsBytes = savedBytes;
      job.savingsPercent = savedPct;
      job.status = "COMPLETED";
      job.stage = "completed";
      job.completedAt = (/* @__PURE__ */ new Date()).toISOString();
      await saveProgress();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      job.status = "FAILED";
      job.stage = "failed";
      job.keptOriginal = true;
      job.errorCode = "OPTIMIZATION_FAILED";
      job.errorMessage = msg;
      await saveProgress();
      await this.updateBookOptimizationColumns(
        input.bookId,
        {
          optimization_status: "FAILED",
          optimization_error: msg.slice(0, 400)
        },
        input.userToken
      );
    } finally {
      try {
        fs10.rmSync(workDir, { recursive: true, force: true });
      } catch {
      }
    }
  }
  async triggerBatchOptimization(options = {}, callerUserId, userToken) {
    if (!this.hasSupabase) {
      throw new Error("Supabase configuration required for batch storage optimization.");
    }
    const limit = Math.max(1, Math.min(200, options.limit ?? 25));
    const dryRun = Boolean(options.dryRun);
    let url = `${this.supabaseUrl}/rest/v1/books?select=id,title,book_url,cover_url,optimization_status,channels!books_channel_id_fkey(user_id)&order=created_at.desc&limit=${limit}`;
    if (!options.coversOnly) {
      url += `&book_url=not.is.null`;
    }
    const resp = await fetch(url, { headers: this.headers(userToken) });
    if (!resp.ok) {
      throw new Error(`Failed to list existing books (${resp.status}).`);
    }
    const rows = await resp.json();
    const report = {
      dryRun,
      scanned: rows.length,
      queued: 0,
      skipped: 0,
      estimatedOrSavedBytes: 0,
      items: []
    };
    for (const row of rows) {
      const ch = Array.isArray(row.channels) ? row.channels[0] : row.channels;
      const ownerId = ch?.user_id || callerUserId || "";
      if (options.userIdFilter && ownerId !== options.userIdFilter) {
        report.skipped += 1;
        report.items.push({ bookId: row.id, title: row.title, action: "skipped", reason: "user_filter" });
        continue;
      }
      if (row.optimization_status === "COMPLETED" && row.book_url?.includes("/optimized_")) {
        report.skipped += 1;
        report.items.push({ bookId: row.id, title: row.title, action: "skipped", reason: "already_optimized" });
        continue;
      }
      if (row.book_url?.includes("gutenberg.org")) {
        report.skipped += 1;
        report.items.push({ bookId: row.id, title: row.title, action: "skipped", reason: "seed_placeholder" });
        continue;
      }
      if (dryRun) {
        report.items.push({ bookId: row.id, title: row.title, action: "dry_run_candidate" });
        continue;
      }
      const job = await this.enqueueOptimization({
        bookId: row.id,
        userId: ownerId,
        userToken,
        sourceUrl: options.coversOnly ? null : row.book_url,
        coverUrl: options.booksOnly ? null : row.cover_url,
        formatHint: options.coversOnly ? "cover" : void 0
      });
      report.queued += 1;
      report.items.push({
        bookId: row.id,
        title: row.title,
        action: "queued",
        jobId: job.jobId
      });
    }
    return report;
  }
  async fetchSummaryStats(userToken) {
    const empty = {
      totalJobs: 0,
      completedJobs: 0,
      pendingOrOptimizing: 0,
      failedJobs: 0,
      deduplicatedCount: 0,
      totalOriginalBytes: 0,
      totalOptimizedBytes: 0,
      totalSavedBytes: 0,
      recentJobs: Array.from(this.jobs.values()).slice(0, 20)
    };
    if (!this.hasSupabase) return empty;
    try {
      const resp = await fetch(
        `${this.supabaseUrl}/rest/v1/book_optimization_jobs?order=updated_at.desc&limit=100`,
        { headers: this.headers(userToken) }
      );
      if (!resp.ok) return empty;
      const rows = await resp.json();
      let totalOriginalBytes = 0;
      let totalOptimizedBytes = 0;
      let totalSavedBytes = 0;
      let completedJobs = 0;
      let pendingOrOptimizing = 0;
      let failedJobs = 0;
      let deduplicatedCount = 0;
      for (const r of rows) {
        if (r.status === "COMPLETED") completedJobs += 1;
        else if (r.status === "FAILED") failedJobs += 1;
        else pendingOrOptimizing += 1;
        if (r.deduplicated) deduplicatedCount += 1;
        totalOriginalBytes += Number(r.original_size_bytes || 0);
        totalOptimizedBytes += Number(r.optimized_size_bytes || 0);
        totalSavedBytes += Number(r.savings_bytes || 0);
      }
      return {
        totalJobs: rows.length,
        completedJobs,
        pendingOrOptimizing,
        failedJobs,
        deduplicatedCount,
        totalOriginalBytes,
        totalOptimizedBytes,
        totalSavedBytes,
        recentJobs: rows.slice(0, 20)
      };
    } catch {
      return empty;
    }
  }
  async close() {
    if (this.queuePromise) {
      const q = await this.queuePromise;
      await q.close();
      this.queuePromise = null;
    }
  }
};

// src/lib/compression/optimizationRoutes.ts
var ADMIN_OWNER_EMAIL = "shashaaiteam@gmail.com";
function isSameOriginMutationAllowed2(req, allowedOrigins) {
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim()) {
    return allowedOrigins.has(origin.trim());
  }
  const hasCustomHeader = req.headers["x-requested-with"] === "XMLHttpRequest";
  const hasBearer = typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ");
  return hasCustomHeader || hasBearer || req.headers.origin === void 0;
}
function sanitizeBookId(raw) {
  const val = Array.isArray(raw) ? raw[0] : raw;
  const clean = String(val || "").trim();
  if (!clean || clean.length > 140 || /[/\\]/.test(clean) || clean.includes("..") || /\0/.test(clean)) {
    throw new PdfValidationError("Invalid bookId format.", 400, "INVALID_ID");
  }
  return clean;
}
async function isCallerAdmin(userToken) {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || "";
  if (!supabaseUrl || !anonKey || !userToken) return false;
  try {
    const userResp = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${userToken}` }
    });
    if (userResp.ok) {
      const userJson = await userResp.json();
      if ((userJson.email || "").trim().toLowerCase() === ADMIN_OWNER_EMAIL) {
        return true;
      }
      if (userJson.id) {
        const rpcResp = await fetch(`${supabaseUrl}/rest/v1/rpc/is_admin`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: anonKey,
            Authorization: `Bearer ${userToken}`
          },
          body: JSON.stringify({ _user_id: userJson.id })
        });
        if (rpcResp.ok) {
          const isAdm = await rpcResp.json();
          if (isAdm) return true;
        }
      }
    }
  } catch {
  }
  return false;
}
function registerCompressionRoutes(app, deps) {
  const { manager, verifyStrictAuth: verifyStrictAuth2, checkRateLimit: checkRateLimit2, getAllowedOrigins } = deps;
  const authorizer = deps.authorizer || createSupabaseBookAuthorizer({
    supabaseUrl: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
    supabaseAnonKey: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    supabaseSecretKey: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  });
  app.get("/api/compression/health", async (_req, res) => {
    const capabilities = await manager.getCapabilities();
    res.json({
      ok: true,
      service: "book-compression-pipeline",
      capabilities
    });
  });
  app.post("/api/compression/books/:bookId/optimize", async (req, res) => {
    if (!isSameOriginMutationAllowed2(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth2(req);
    if (!auth.authenticated || !auth.userId) {
      return res.status(401).json({ error: auth.error || "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!checkRateLimit2(`book_opt:${auth.userId}`, 60)) {
      return res.status(429).json({ error: "Too many optimization requests.", code: "RATE_LIMITED" });
    }
    try {
      const bookId = sanitizeBookId(req.params.bookId);
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookMutationAuthorized({ access, callerUserId: auth.userId });
      const body = req.body || {};
      const sourceUrl = typeof body.sourceUrl === "string" && body.sourceUrl.trim() || access.bookUrl || void 0;
      const tempObjectPath = typeof body.tempObjectPath === "string" && body.tempObjectPath.trim() ? body.tempObjectPath.trim() : void 0;
      if (!tempObjectPath && !sourceUrl && !body.coverUrl) {
        return res.status(400).json({
          error: "tempObjectPath, sourceUrl, or coverUrl is required.",
          code: "MISSING_SOURCE"
        });
      }
      const job = await manager.enqueueOptimization({
        bookId,
        userId: auth.userId,
        userToken: auth.token,
        tempObjectPath,
        sourceUrl,
        coverUrl: typeof body.coverUrl === "string" ? body.coverUrl.trim() : void 0,
        fileName: typeof body.fileName === "string" ? body.fileName.trim() : void 0,
        formatHint: body.format,
        waitForCompletion: Boolean(body.wait)
      });
      const status = job.status === "COMPLETED" ? 200 : 202;
      return res.status(status).json({ job });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to queue book optimization.",
        code: "COMPRESSION_ENQUEUE_FAILED"
      });
    }
  });
  app.get("/api/compression/books/:bookId/status", async (req, res) => {
    const auth = req.headers.authorization?.trim() ? await verifyStrictAuth2(req) : { authenticated: false };
    if (req.headers.authorization?.trim() && !auth.authenticated) {
      return res.status(401).json({ error: "Unauthorized", code: "UNAUTHORIZED" });
    }
    try {
      const bookId = sanitizeBookId(req.params.bookId);
      const access = await authorizer.getBookAccess(bookId, auth.token);
      assertBookReadAuthorized({ access, callerUserId: auth.userId });
      const job = manager.getLatestJobForBook(bookId);
      return res.json({ bookId, job });
    } catch (err) {
      if (err instanceof PdfValidationError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(500).json({ error: "Failed to check optimization status." });
    }
  });
  app.get("/api/compression/admin/summary", async (req, res) => {
    const auth = await verifyStrictAuth2(req);
    if (!auth.authenticated || !auth.userId) {
      return res.status(401).json({ error: "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!await isCallerAdmin(auth.token)) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }
    const [capabilities, stats] = await Promise.all([
      manager.getCapabilities(),
      manager.fetchSummaryStats(auth.token)
    ]);
    return res.json({ capabilities, stats });
  });
  app.post("/api/compression/admin/batch", async (req, res) => {
    if (!isSameOriginMutationAllowed2(req, getAllowedOrigins())) {
      return res.status(403).json({ error: "Untrusted request origin.", code: "CSRF_REJECTED" });
    }
    const auth = await verifyStrictAuth2(req);
    if (!auth.authenticated || !auth.userId) {
      return res.status(401).json({ error: "Authentication required.", code: "UNAUTHORIZED" });
    }
    if (!await isCallerAdmin(auth.token)) {
      return res.status(403).json({ error: "Admin authorization required.", code: "FORBIDDEN" });
    }
    try {
      const body = req.body || {};
      const report = await manager.triggerBatchOptimization(
        {
          limit: typeof body.limit === "number" ? body.limit : 25,
          dryRun: Boolean(body.dryRun),
          booksOnly: Boolean(body.booksOnly),
          coversOnly: Boolean(body.coversOnly)
        },
        auth.userId,
        auth.token
      );
      return res.status(body.dryRun ? 200 : 202).json({ report });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Batch compression failed.",
        code: "BATCH_FAILED"
      });
    }
  });
}

// src/lib/account/deleteAccountServer.ts
var STORAGE_BUCKETS = ["avatars", "books"];
async function cleanupUserStorageWithAdminKey(params) {
  const { supabaseUrl, serviceKey, userId, fetchImpl } = params;
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json"
  };
  for (const bucket of STORAGE_BUCKETS) {
    try {
      const listRes = await fetchImpl(`${supabaseUrl}/storage/v1/object/list/${bucket}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ prefix: userId, limit: 1e3 })
      });
      if (!listRes.ok) continue;
      const top = await listRes.json();
      const paths = [];
      for (const entry of top || []) {
        if (!entry?.name) continue;
        if (entry.id === null) {
          const nestedRes = await fetchImpl(`${supabaseUrl}/storage/v1/object/list/${bucket}`, {
            method: "POST",
            headers,
            body: JSON.stringify({ prefix: `${userId}/${entry.name}`, limit: 1e3 })
          });
          if (nestedRes.ok) {
            const nested = await nestedRes.json();
            for (const f of nested || []) {
              if (f?.name && f.id !== null) {
                paths.push(`${userId}/${entry.name}/${f.name}`);
              }
            }
          }
        } else {
          paths.push(`${userId}/${entry.name}`);
        }
      }
      if (paths.length > 0) {
        await fetchImpl(`${supabaseUrl}/storage/v1/object/${bucket}`, {
          method: "DELETE",
          headers,
          body: JSON.stringify({ prefixes: paths })
        });
      }
    } catch {
    }
  }
}
async function cleanupUserTablesWithAdminKey(params) {
  const { supabaseUrl, serviceKey, userId, fetchImpl } = params;
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json"
  };
  const rpcRes = await fetchImpl(`${supabaseUrl}/rest/v1/rpc/delete_user_account`, {
    method: "POST",
    headers,
    body: JSON.stringify({ p_user_id: userId })
  });
  if (rpcRes.ok) {
    return;
  }
  const safeDelete = async (pathAndQuery) => {
    try {
      await fetchImpl(`${supabaseUrl}/rest/v1/${pathAndQuery}`, {
        method: "DELETE",
        headers
      });
    } catch {
    }
  };
  const safeNullify = async (pathAndQuery, patch) => {
    try {
      await fetchImpl(`${supabaseUrl}/rest/v1/${pathAndQuery}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify(patch)
      });
    } catch {
    }
  };
  const eqUid = encodeURIComponent(userId);
  await Promise.all([
    safeNullify(`book_deletion_requests?reviewed_by=eq.${eqUid}`, { reviewed_by: null }),
    safeNullify(`book_reports?reviewed_by=eq.${eqUid}`, { reviewed_by: null }),
    safeNullify(`channels?approved_by=eq.${eqUid}`, { approved_by: null })
  ]);
  try {
    const chRes = await fetchImpl(
      `${supabaseUrl}/rest/v1/channels?user_id=eq.${eqUid}&select=id`,
      { headers }
    );
    if (chRes.ok) {
      const channels = await chRes.json();
      for (const ch of channels || []) {
        if (!ch?.id) continue;
        const eqCh = encodeURIComponent(ch.id);
        await safeDelete(`book_analytics_events?channel_id=eq.${eqCh}`);
        await safeDelete(`book_reading_sessions?channel_id=eq.${eqCh}`);
        await safeDelete(`channel_subscription_events?channel_id=eq.${eqCh}`);
        await safeDelete(`channel_analytics?channel_id=eq.${eqCh}`);
        await safeDelete(`books?channel_id=eq.${eqCh}`);
      }
    }
  } catch {
  }
  await Promise.all([
    safeDelete(`user_sessions?user_id=eq.${eqUid}`),
    safeDelete(`saved_books?user_id=eq.${eqUid}`),
    safeDelete(`likes?user_id=eq.${eqUid}`),
    safeDelete(`comment_likes?user_id=eq.${eqUid}`),
    safeDelete(`book_comments?user_id=eq.${eqUid}`),
    safeDelete(`subscriptions?user_id=eq.${eqUid}`),
    safeDelete(`book_reading_progress?user_id=eq.${eqUid}`),
    safeDelete(`reader_bookmarks?user_id=eq.${eqUid}`),
    safeDelete(`book_notes?user_id=eq.${eqUid}`),
    safeDelete(`book_loans?user_id=eq.${eqUid}`),
    safeDelete(`reading_goals?user_id=eq.${eqUid}`),
    safeDelete(`shelves?user_id=eq.${eqUid}`),
    safeDelete(`notifications?user_id=eq.${eqUid}`),
    safeDelete(`bookshelf_header_ads?owner_id=eq.${eqUid}`),
    safeDelete(`book_translations?user_id=eq.${eqUid}`),
    safeDelete(`audiobook_jobs?user_id=eq.${eqUid}`),
    safeDelete(`audiobook_segments?user_id=eq.${eqUid}`),
    safeDelete(`listening_progress?user_id=eq.${eqUid}`),
    safeDelete(`user_voice_preferences?user_id=eq.${eqUid}`),
    safeDelete(`user_ad_preferences?user_id=eq.${eqUid}`),
    safeDelete(`app_promotion_views?viewer_id=eq.${eqUid}`),
    safeDelete(`user_roles?user_id=eq.${eqUid}`)
  ]);
  await safeDelete(`channels?user_id=eq.${eqUid}`);
  await safeDelete(`profiles?id=eq.${eqUid}`);
}
function registerAccountDeletionRoutes(app, deps) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  app.post("/api/account/delete", async (req, res) => {
    const requestOrigin = req.headers.origin;
    if (requestOrigin) {
      const allowedSet = deps.getAllowedOrigins();
      const allowed = resolveCorsOrigin(
        requestOrigin,
        process.env.APP_URL,
        Array.from(allowedSet).join(",")
      );
      if (!allowed) {
        return res.status(403).json({ ok: false, error: "Forbidden origin" });
      }
    }
    const auth = await deps.verifyStrictAuth(req);
    if (!auth.authenticated || !auth.userId) {
      return res.status(401).json({
        ok: false,
        error: auth.error || "Authentication is required to delete your account."
      });
    }
    if (!deps.checkRateLimit(`account-delete:${auth.userId}`, 10)) {
      return res.status(429).json({
        ok: false,
        error: "Too many account deletion attempts. Please wait a moment."
      });
    }
    const confirmation = String(req.body?.confirmation || "").trim().toUpperCase();
    if (confirmation !== "DELETE") {
      return res.status(400).json({
        ok: false,
        error: "Confirmation text 'DELETE' is required."
      });
    }
    if (!deps.supabaseUrl || !deps.supabaseSecretKey) {
      return res.status(501).json({
        ok: false,
        code: "ADMIN_KEY_NOT_CONFIGURED",
        error: "Server-side admin deletion is not configured on this instance."
      });
    }
    try {
      await cleanupUserStorageWithAdminKey({
        supabaseUrl: deps.supabaseUrl,
        serviceKey: deps.supabaseSecretKey,
        userId: auth.userId,
        fetchImpl
      });
      await cleanupUserTablesWithAdminKey({
        supabaseUrl: deps.supabaseUrl,
        serviceKey: deps.supabaseSecretKey,
        userId: auth.userId,
        fetchImpl
      });
      const authDeleteRes = await fetchImpl(
        `${deps.supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(auth.userId)}`,
        {
          method: "DELETE",
          headers: {
            apikey: deps.supabaseSecretKey,
            Authorization: `Bearer ${deps.supabaseSecretKey}`
          }
        }
      );
      if (!authDeleteRes.ok && authDeleteRes.status !== 404) {
        const bodyText = await authDeleteRes.text();
        return res.status(500).json({
          ok: false,
          error: `Unable to delete auth user (${authDeleteRes.status}): ${bodyText.slice(0, 180)}`
        });
      }
      return res.json({ ok: true, method: "server_admin" });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : "Failed to delete account."
      });
    }
  });
}

// src/server/app.ts
var PORT = Number(process.env.PORT || 3e3);
var SUPABASE_ENABLED = true;
var resolvedSupabase = resolveSupabaseConfig({
  url: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL,
  key: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  jwksUrl: process.env.SUPABASE_JWKS_URL
});
var SUPABASE_URL = SUPABASE_ENABLED ? resolvedSupabase.url : "";
var SUPABASE_ANON_KEY = SUPABASE_ENABLED ? resolvedSupabase.publishableKey : "";
var SUPABASE_JWKS_URL = SUPABASE_ENABLED ? resolvedSupabase.jwksUrl : "";
var SUPABASE_AUTH_CONFIGURED = Boolean(SUPABASE_ENABLED && SUPABASE_URL && SUPABASE_ANON_KEY);
var cachedJwks = null;
async function getSupabaseJwks() {
  const now = Date.now();
  if (cachedJwks && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }
  if (!SUPABASE_JWKS_URL) return [];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3e3);
    const resp = await fetch(SUPABASE_JWKS_URL, { signal: controller.signal });
    clearTimeout(timer);
    if (resp.ok) {
      const body = await resp.json();
      const keys = Array.isArray(body?.keys) ? body.keys : [];
      cachedJwks = { keys, expiresAt: now + 10 * 6e4 };
      return keys;
    }
  } catch {
  }
  return cachedJwks?.keys ?? [];
}
var FAST_TRANSLATION_MODEL = "gemini-3.1-flash-lite";
var TRANSLATION_MODEL = "gemini-4-hydrogen";
var TTS_STANDARD_MODEL = "gemini-3.8-flash-lite-tts";
var TTS_DIALOGUE_MODEL = "gemini-3.8-flash-tts";
var MAX_TRANSLATION_CACHE = 400;
var MAX_AUDIO_CACHE = 240;
var MAX_AUTH_CACHE = 500;
var AUTH_CACHE_TTL_MS = 12e4;
var translationCache = /* @__PURE__ */ new Map();
var audioCache = /* @__PURE__ */ new Map();
var inflightTts = /* @__PURE__ */ new Map();
var inflightTranslations = /* @__PURE__ */ new Map();
var verifiedAuthCache = /* @__PURE__ */ new Map();
var rateBuckets = /* @__PURE__ */ new Map();
var RATE_LIMIT_WINDOW_MS = 6e4;
var RATE_LIMIT_MAX_REQ = 150;
var GUEST_RATE_LIMIT_MAX_REQ = 70;
function checkRateLimit(key, maxReq = RATE_LIMIT_MAX_REQ) {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (bucket.count >= maxReq) return false;
  bucket.count += 1;
  return true;
}
var geminiTranslateCooldownUntil = 0;
var geminiTtsCooldownUntil = 0;
function getGenAiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: "v1beta",
    httpOptions: {
      timeout: 12e3,
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
function sha256(input) {
  return crypto11.createHash("sha256").update(input, "utf8").digest("hex");
}
function setBoundedCache(map, key, value, limit) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === void 0) break;
    map.delete(oldest);
  }
}
function ensurePlayableWavBuffer(rawBuffer, mimeType) {
  if (rawBuffer.length >= 12 && rawBuffer.subarray(0, 4).toString("ascii") === "RIFF" && rawBuffer.subarray(8, 12).toString("ascii") === "WAVE") {
    return rawBuffer;
  }
  const rateMatch = /rate=(\d+)/i.exec(mimeType || "");
  const sampleRate = rateMatch ? Math.max(8e3, Math.min(96e3, Number(rateMatch[1]))) : 24e3;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + rawBuffer.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(rawBuffer.length, 40);
  return Buffer.concat([header, rawBuffer]);
}
async function withRetry(fn, maxRetries = 1) {
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const errName = err?.name || "";
      const errMsg = err instanceof Error ? err.message : String(err || "");
      if (errName === "AbortError" || /timeout|timed out|aborted/i.test(errMsg)) {
        break;
      }
      const status = Number(err?.status || 0);
      if (status === 429 || /RESOURCE_EXHAUSTED|rate limit/i.test(errMsg)) break;
      const retryable = status >= 500;
      if (!retryable || attempt === maxRetries) break;
      await new Promise((r) => setTimeout(r, 250 + Math.floor(Math.random() * 120)));
    }
  }
  throw lastErr;
}
async function verifyCallerAuth(req) {
  const authHeader = req.headers.authorization || "";
  const guestId = `anon-${sha256(req.ip || "local").slice(0, 12)}`;
  if (!SUPABASE_AUTH_CONFIGURED) {
    const token2 = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const callerKey = token2 ? sha256(token2).slice(0, 12) : guestId;
    return { ok: true, callerId: callerKey, isGuest: !token2 };
  }
  if (!authHeader.startsWith("Bearer ")) {
    return { ok: true, callerId: guestId, isGuest: true };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return { ok: true, callerId: guestId, isGuest: true };
  }
  const tokenHash = sha256(token);
  const now = Date.now();
  const cached = verifiedAuthCache.get(tokenHash);
  if (cached && cached.expiresAt > now) {
    return { ok: true, callerId: cached.callerId };
  }
  if (cached) {
    verifiedAuthCache.delete(tokenHash);
  }
  try {
    const jwks = await getSupabaseJwks();
    if (jwks.length > 0) {
      const jwksCheck = verifyJwtWithJwks(token, jwks);
      if (jwksCheck.valid && jwksCheck.claims?.sub) {
        const callerId = jwksCheck.claims.sub;
        setBoundedCache(
          verifiedAuthCache,
          tokenHash,
          { callerId, expiresAt: now + AUTH_CACHE_TTL_MS },
          MAX_AUTH_CACHE
        );
        return { ok: true, callerId };
      }
      if (jwksCheck.reason === "token_expired") {
        return { ok: true, callerId: guestId, isGuest: true };
      }
    }
  } catch {
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: SUPABASE_ANON_KEY
      },
      signal: controller.signal
    });
    clearTimeout(timer);
    if (resp.ok) {
      const user = await resp.json();
      const callerId = user.id || tokenHash.slice(0, 12);
      setBoundedCache(
        verifiedAuthCache,
        tokenHash,
        { callerId, expiresAt: now + AUTH_CACHE_TTL_MS },
        MAX_AUTH_CACHE
      );
      return { ok: true, callerId };
    }
    if (resp.status === 401 || resp.status === 403) {
      verifiedAuthCache.delete(tokenHash);
      return { ok: true, callerId: guestId, isGuest: true };
    }
  } catch {
  }
  return { ok: true, callerId: tokenHash.slice(0, 12) };
}
async function verifyStrictAuth(req) {
  const rawAuth = req.headers.authorization;
  if (!rawAuth || !rawAuth.trim()) {
    return { authenticated: false };
  }
  if (!rawAuth.startsWith("Bearer ")) {
    return { authenticated: false, error: "Invalid Authorization header format" };
  }
  const token = rawAuth.slice(7).trim();
  if (!token) {
    return { authenticated: false, error: "Empty Bearer token" };
  }
  if (!SUPABASE_AUTH_CONFIGURED) {
    return { authenticated: false, error: "Authentication service unavailable" };
  }
  const tokenHash = sha256(token);
  const now = Date.now();
  const cached = verifiedAuthCache.get(tokenHash);
  if (cached && cached.expiresAt > now) {
    return { authenticated: true, userId: cached.callerId, token };
  }
  if (cached) {
    verifiedAuthCache.delete(tokenHash);
  }
  try {
    const jwks = await getSupabaseJwks();
    if (jwks.length > 0) {
      const jwksCheck = verifyJwtWithJwks(token, jwks);
      if (jwksCheck.valid && jwksCheck.claims?.sub) {
        const userId = jwksCheck.claims.sub;
        setBoundedCache(
          verifiedAuthCache,
          tokenHash,
          { callerId: userId, expiresAt: now + AUTH_CACHE_TTL_MS },
          MAX_AUTH_CACHE
        );
        return { authenticated: true, userId, token };
      }
      if (jwksCheck.reason && jwksCheck.reason !== "signing_key_not_found") {
        return { authenticated: false, error: "Invalid or expired session token" };
      }
    }
  } catch {
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: SUPABASE_ANON_KEY
      },
      signal: controller.signal
    });
    clearTimeout(timer);
    if (resp.ok) {
      const user = await resp.json();
      if (user?.id) {
        setBoundedCache(
          verifiedAuthCache,
          tokenHash,
          { callerId: user.id, expiresAt: now + AUTH_CACHE_TTL_MS },
          MAX_AUTH_CACHE
        );
        return { authenticated: true, userId: user.id, token };
      }
    }
    return { authenticated: false, error: "Invalid or expired session token" };
  } catch {
    return { authenticated: false, error: "Unable to verify session token" };
  }
}
function createSupabaseStatusExecutor() {
  const buildHeaders = (userToken) => ({
    "Content-Type": "application/json",
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${userToken || SUPABASE_ANON_KEY}`
  });
  const isMissingRpcResponse = (status, body) => status === 404 || body?.code === "PGRST202" || /could not find the function/i.test(String(body?.message || ""));
  return {
    async recordStatusView({ statusId, userId, userToken, anonymousDeviceId }) {
      const resp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/record_status_view`, {
        method: "POST",
        headers: buildHeaders(userToken),
        body: JSON.stringify({
          p_promotion_id: statusId,
          p_anonymous_device_id: anonymousDeviceId
        })
      });
      const rawText = await resp.text();
      let parsed = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }
      if (resp.ok && parsed && typeof parsed === "object") {
        const success = Boolean(parsed.success);
        const errMsg = typeof parsed.error === "string" ? parsed.error : void 0;
        let httpStatus = 200;
        if (!success) {
          httpStatus = /expired/i.test(errMsg || "") ? 410 : /not found/i.test(errMsg || "") ? 404 : 400;
        }
        return {
          httpStatus,
          body: {
            success,
            counted: Boolean(parsed.counted),
            status_id: String(parsed.status_id || statusId),
            total_views: Number(parsed.total_views || 0),
            identity_type: parsed.identity_type === "authenticated" ? "authenticated" : "anonymous",
            message: typeof parsed.message === "string" ? parsed.message : void 0,
            error: errMsg
          }
        };
      }
      if (isMissingRpcResponse(resp.status, parsed)) {
        if (userToken && userId) {
          const checkResp = await fetch(
            `${SUPABASE_URL}/rest/v1/app_promotion_views?promotion_id=eq.${encodeURIComponent(statusId)}&viewer_id=eq.${encodeURIComponent(userId)}&select=id`,
            { headers: buildHeaders(userToken) }
          );
          const alreadyRows = checkResp.ok ? await checkResp.json() : [];
          const alreadyViewed = Array.isArray(alreadyRows) && alreadyRows.length > 0;
          const legacyResp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/record_app_promotion_view`, {
            method: "POST",
            headers: buildHeaders(userToken),
            body: JSON.stringify({ p_promotion_id: statusId })
          });
          if (legacyResp.ok) {
            const legacyTotal = Number(await legacyResp.json()) || 0;
            return {
              httpStatus: 200,
              body: {
                success: true,
                counted: !alreadyViewed,
                status_id: statusId,
                total_views: legacyTotal,
                identity_type: "authenticated",
                message: alreadyViewed ? "Status already viewed by this identity" : "View registered successfully"
              }
            };
          }
          const upsertResp = await fetch(
            `${SUPABASE_URL}/rest/v1/app_promotion_views?on_conflict=promotion_id,viewer_id`,
            {
              method: "POST",
              headers: {
                ...buildHeaders(userToken),
                Prefer: "resolution=ignore-duplicates,return=minimal"
              },
              body: JSON.stringify({
                promotion_id: statusId,
                viewer_id: userId
              })
            }
          );
          if (upsertResp.ok || upsertResp.status === 409) {
            const authInfo = await this.getAuthoritativeStatusViews({ statusId });
            return {
              httpStatus: 200,
              body: {
                success: true,
                counted: !alreadyViewed && upsertResp.status !== 409,
                status_id: statusId,
                total_views: alreadyViewed ? authInfo.total_views : Math.max(1, authInfo.total_views),
                identity_type: "authenticated",
                message: alreadyViewed ? "Status already viewed by this identity" : "View registered successfully"
              }
            };
          }
        }
        return {
          httpStatus: 503,
          body: {
            success: false,
            counted: false,
            status_id: statusId,
            total_views: 0,
            code: "MIGRATION_PENDING",
            error: "Status view tracking SQL migration is pending on Supabase"
          }
        };
      }
      return {
        httpStatus: resp.status >= 400 ? resp.status : 500,
        body: {
          success: false,
          counted: false,
          status_id: statusId,
          total_views: 0,
          error: (parsed && typeof parsed.message === "string" ? parsed.message : void 0) || "Failed to record status view"
        }
      };
    },
    async getViewedStatusIds({ userId, userToken, anonymousDeviceId }) {
      const resp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/get_my_status_views`, {
        method: "POST",
        headers: buildHeaders(userToken),
        body: JSON.stringify({
          p_anonymous_device_id: anonymousDeviceId
        })
      });
      if (resp.ok) {
        const data = await resp.json();
        return Array.isArray(data) ? data.filter((v) => typeof v === "string") : [];
      }
      if (userId && userToken) {
        const fallbackResp = await fetch(
          `${SUPABASE_URL}/rest/v1/app_promotion_views?viewer_id=eq.${encodeURIComponent(userId)}&select=promotion_id`,
          { headers: buildHeaders(userToken) }
        );
        if (fallbackResp.ok) {
          const rows = await fallbackResp.json();
          return Array.isArray(rows) ? rows.map((r) => r.promotion_id).filter((v) => typeof v === "string") : [];
        }
      }
      return [];
    },
    async reconcileAnonymousViews({ userToken, anonymousDeviceId }) {
      const resp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/reconcile_anonymous_status_views`, {
        method: "POST",
        headers: buildHeaders(userToken),
        body: JSON.stringify({
          p_anonymous_device_id: anonymousDeviceId
        })
      });
      if (!resp.ok) {
        return 0;
      }
      const count = Number(await resp.json());
      return Number.isFinite(count) ? count : 0;
    },
    async getAuthoritativeStatusViews({ statusId }) {
      const resp = await fetch(
        `${SUPABASE_URL}/rest/v1/app_promotions?id=eq.${encodeURIComponent(statusId)}&select=id,views_count`,
        { headers: buildHeaders(null) }
      );
      if (!resp.ok) {
        return { found: false, total_views: 0 };
      }
      const rows = await resp.json();
      if (!Array.isArray(rows) || rows.length === 0) {
        return { found: false, total_views: 0 };
      }
      return { found: true, total_views: Number(rows[0]?.views_count || 0) };
    }
  };
}
function mapAiError(err) {
  const rawMsg = err instanceof Error ? err.message : String(err || "Unknown AI error");
  const status = Number(err?.status || 0);
  if (status === 400 && /API_KEY_INVALID/i.test(rawMsg)) {
    return { status: 401, code: "API_KEY_INVALID", message: "Gemini API key is invalid. Please check Settings > Secrets." };
  }
  if (status === 403 || /PERMISSION_DENIED/i.test(rawMsg)) {
    return { status: 403, code: "PERMISSION_DENIED", message: "Gemini API permission denied. Please check your API key." };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit/i.test(rawMsg)) {
    return { status: 429, code: "RATE_LIMITED", message: "AI service rate limit reached. Please wait a moment and retry." };
  }
  if (status === 404 || /NOT_FOUND/i.test(rawMsg)) {
    return { status: 502, code: "MODEL_NOT_FOUND", message: "Configured AI model is temporarily unavailable." };
  }
  return { status: 502, code: "AI_SERVICE_ERROR", message: rawMsg.slice(0, 220) };
}
var VALID_VOICES = new Set(VOICE_LIBRARY.map((v) => v.id));
function normalizeVoice(v) {
  if (v && VALID_VOICES.has(v)) {
    return v;
  }
  return "Kore";
}
async function startServer() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use("/api", (req, res, next) => {
    const allowedOrigin = resolveCorsOrigin(
      req.headers.origin,
      process.env.APP_URL,
      process.env.CORS_ALLOWED_ORIGINS
    );
    res.setHeader("Vary", "Origin");
    if (allowedOrigin) {
      res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization, X-Requested-With, x-sv-device-token"
      );
      res.setHeader("Access-Control-Expose-Headers", "X-SV-Device-Token");
      res.setHeader("Access-Control-Max-Age", "86400");
    }
    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }
    next();
  });
  const resolveDeviceSigningSecret = () => {
    const envSecret = process.env.DEVICE_ID_SECRET?.trim() || process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (envSecret) return envSecret;
    return crypto11.randomBytes(32).toString("hex");
  };
  const deviceSigningSecret = resolveDeviceSigningSecret();
  registerStatusViewRoutes(app, {
    verifyStrictAuth,
    checkRateLimit,
    deviceSigningSecret,
    getAllowedOrigins: () => getAllowedCorsOrigins(process.env.APP_URL, process.env.CORS_ALLOWED_ORIGINS),
    executor: createSupabaseStatusExecutor()
  });
  const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
  const bookAuthorizer = createSupabaseBookAuthorizer({
    supabaseUrl: SUPABASE_URL,
    supabaseAnonKey: SUPABASE_ANON_KEY,
    supabaseSecretKey
  });
  const pdfEngineManager = new PdfEngineManager({
    supabaseUrl: SUPABASE_URL,
    supabaseAnonKey: SUPABASE_ANON_KEY,
    supabaseSecretKey
  });
  registerPdfEngineRoutes(app, {
    manager: pdfEngineManager,
    verifyStrictAuth,
    checkRateLimit,
    getAllowedOrigins: () => getAllowedCorsOrigins(process.env.APP_URL, process.env.CORS_ALLOWED_ORIGINS),
    authorizer: bookAuthorizer
  });
  const bookOptimizationManager = new BookOptimizationManager({
    supabaseUrl: SUPABASE_URL,
    supabaseAnonKey: SUPABASE_ANON_KEY,
    supabaseSecretKey
  });
  registerCompressionRoutes(app, {
    manager: bookOptimizationManager,
    verifyStrictAuth,
    checkRateLimit,
    getAllowedOrigins: () => getAllowedCorsOrigins(process.env.APP_URL, process.env.CORS_ALLOWED_ORIGINS),
    authorizer: bookAuthorizer
  });
  registerAccountDeletionRoutes(app, {
    verifyStrictAuth,
    checkRateLimit,
    getAllowedOrigins: () => getAllowedCorsOrigins(process.env.APP_URL, process.env.CORS_ALLOWED_ORIGINS),
    supabaseUrl: SUPABASE_URL,
    supabaseAnonKey: SUPABASE_ANON_KEY,
    supabaseSecretKey
  });
  app.get("/api/ai/health", (_req, res) => {
    const configured = Boolean(getGenAiClient());
    res.json({
      configured,
      freeFallbackAvailable: true,
      supabase: {
        configured: SUPABASE_AUTH_CONFIGURED,
        projectRef: resolvedSupabase.projectRef
      },
      models: {
        translation: FAST_TRANSLATION_MODEL,
        tts: TTS_STANDARD_MODEL,
        dialogueTts: TTS_DIALOGUE_MODEL
      },
      limits: {
        maxBlocksPerTranslateBatch: 16,
        maxCharsPerTtsSegment: 1600
      }
    });
  });
  app.get("/api/v1/health", (_req, res) => {
    res.json({
      ok: true,
      service: "sha-verse-bookshelf",
      supabaseConfigured: SUPABASE_AUTH_CONFIGURED,
      projectRef: resolvedSupabase.projectRef,
      aiConfigured: Boolean(getGenAiClient()),
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
  });
  app.get("/api/v1/books/lookup-isbn/:isbn", async (req, res) => {
    const callerKey = sha256(req.ip || "local").slice(0, 12);
    if (!checkRateLimit(`isbn:${callerKey}`)) {
      return res.status(429).json({ error: "Too many ISBN lookup requests. Please wait a moment." });
    }
    const cleanIsbn = String(req.params.isbn || "").replace(/[^0-9Xx]/g, "").toUpperCase();
    if (!/^(?:\d{9}[\dX]|\d{13})$/.test(cleanIsbn)) {
      return res.status(400).json({ error: "Please enter a valid 10-digit or 13-digit ISBN." });
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const url = `https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(cleanIsbn)}&format=json&jscmd=data`;
      const resp = await fetch(url, {
        headers: { "User-Agent": "Sha-Verse-Bookshelf/1.0" },
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!resp.ok) {
        return res.status(502).json({ error: "ISBN metadata provider returned an error." });
      }
      const payload = await resp.json();
      const record = payload[`ISBN:${cleanIsbn}`];
      if (!record) {
        return res.status(404).json({ error: `No book metadata found for ISBN ${cleanIsbn}.` });
      }
      const description = typeof record.notes === "string" ? record.notes : typeof record.notes?.value === "string" ? record.notes.value : "";
      return res.json({
        isbn: cleanIsbn,
        title: record.title || "",
        subtitle: record.subtitle || "",
        author: Array.isArray(record.authors) ? record.authors.map((a) => a.name).filter(Boolean).join(", ") : "",
        publisher: Array.isArray(record.publishers) && record.publishers[0]?.name ? record.publishers[0].name : "",
        publicationDate: record.publish_date || "",
        pages: typeof record.number_of_pages === "number" ? record.number_of_pages : void 0,
        coverUrl: record.cover?.large || record.cover?.medium || record.cover?.small || "",
        description,
        subjects: Array.isArray(record.subjects) ? record.subjects.slice(0, 6).map((s) => s.name).filter(Boolean) : []
      });
    } catch {
      return res.status(504).json({ error: "ISBN lookup timed out. Please try again or enter details manually." });
    }
  });
  app.get("/api/ai/voices", (_req, res) => {
    res.json({
      voices: VOICE_LIBRARY,
      styles: NARRATION_STYLES,
      languages: SUPPORTED_LANGUAGES
    });
  });
  app.post("/api/ai/detect-language", async (req, res) => {
    const auth = await verifyCallerAuth(req);
    if (!auth.ok) return res.status(auth.status || 401).json({ error: auth.message });
    if (!checkRateLimit(auth.callerId, auth.isGuest ? GUEST_RATE_LIMIT_MAX_REQ : RATE_LIMIT_MAX_REQ)) {
      return res.status(429).json({ error: "Too many requests. Please slow down.", code: "RATE_LIMITED" });
    }
    const sampleText = typeof req.body?.sampleText === "string" ? req.body.sampleText.trim().slice(0, 2200) : "";
    if (!sampleText) {
      return res.status(400).json({ error: "sampleText is required." });
    }
    const ai = getGenAiClient();
    if (ai) {
      try {
        const response = await withRetry(
          () => ai.models.generateContent({
            model: FAST_TRANSLATION_MODEL,
            contents: `Detect the primary language of this book excerpt and return its ISO 639-1 code (e.g., en, hi, ur, ar, bn, es, fr, de, pt, zh, ja, ko, ru, tr, id).

Excerpt:
${sampleText}`,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  languageCode: { type: Type.STRING },
                  languageName: { type: Type.STRING },
                  confidence: { type: Type.NUMBER }
                },
                required: ["languageCode", "languageName", "confidence"]
              }
            }
          })
        );
        const parsed = parseModelJson(response.text || "{}");
        const meta2 = getLanguageMeta(parsed.languageCode || "en");
        return res.json({
          languageCode: meta2.code,
          languageName: parsed.languageName || meta2.name,
          nativeName: meta2.nativeName,
          dir: meta2.dir,
          confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0.9,
          provider: "gemini"
        });
      } catch {
      }
    }
    const scriptGuess = detectScriptLanguage(sampleText);
    let resolvedCode = scriptGuess.languageCode;
    let confidence = scriptGuess.confidence;
    if (resolvedCode === "en") {
      try {
        const gtx = await translateSingleTextFreeGtx({
          text: sampleText.slice(0, 350),
          sourceLanguage: "auto",
          targetLanguage: "en"
        });
        if (gtx.detectedSource) {
          resolvedCode = gtx.detectedSource;
          confidence = 0.88;
        }
      } catch {
      }
    }
    const meta = getLanguageMeta(resolvedCode);
    return res.json({
      languageCode: meta.code,
      languageName: meta.name,
      nativeName: meta.nativeName,
      dir: meta.dir,
      confidence,
      provider: "free_detect"
    });
  });
  app.post("/api/ai/translate", async (req, res) => {
    const auth = await verifyCallerAuth(req);
    if (!auth.ok) return res.status(auth.status || 401).json({ error: auth.message });
    if (!checkRateLimit(auth.callerId, auth.isGuest ? GUEST_RATE_LIMIT_MAX_REQ : RATE_LIMIT_MAX_REQ)) {
      return res.status(429).json({ error: "Too many translation requests. Please wait a moment.", code: "RATE_LIMITED" });
    }
    const {
      bookTitle = "",
      sourceLanguage = "en",
      targetLanguage,
      quality = "high",
      blocks,
      previousContext = [],
      glossary = []
    } = req.body || {};
    if (!targetLanguage || typeof targetLanguage !== "string") {
      return res.status(400).json({ error: "targetLanguage is required." });
    }
    if (!Array.isArray(blocks) || blocks.length === 0 || blocks.length > 20) {
      return res.status(400).json({ error: "blocks must be a non-empty array of up to 20 paragraphs." });
    }
    const sanitizedBlocks = blocks.map((b) => ({
      id: String(b.id || ""),
      type: String(b.type || "paragraph"),
      text: String(b.text || "").slice(0, 6e3)
    }));
    const totalChars = sanitizedBlocks.reduce((acc, b) => acc + b.text.length, 0);
    if (totalChars > 24e3) {
      return res.status(400).json({ error: "Translation batch exceeds maximum character limit (24,000)." });
    }
    const srcMeta = getLanguageMeta(sourceLanguage);
    const tgtMeta = getLanguageMeta(targetLanguage);
    const ai = getGenAiClient();
    const useLiteraryModel = quality === "literary" && sanitizedBlocks.length > 1;
    const selectedModel = ai ? useLiteraryModel ? TRANSLATION_MODEL : FAST_TRANSLATION_MODEL : "free_fallback";
    const cacheKey = sha256(
      JSON.stringify({
        m: selectedModel,
        src: srcMeta.code,
        tgt: tgtMeta.code,
        q: quality,
        g: glossary.slice(0, 40),
        blocks: sanitizedBlocks
      })
    );
    const cached = translationCache.get(cacheKey);
    if (cached) {
      return res.json({
        ...cached,
        targetLanguage: tgtMeta.code,
        dir: tgtMeta.dir,
        provider: ai ? "gemini" : "free_gtx",
        cached: true
      });
    }
    let pending = inflightTranslations.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        if (ai && Date.now() >= geminiTranslateCooldownUntil) {
          try {
            const thinkingLevel = useLiteraryModel ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL;
            const qualityInstruction = quality === "literary" ? "Prioritize literary flow, natural storytelling tone, idioms, cultural nuance, and dialogue voice in the target language while remaining faithful to the author's meaning." : quality === "high" ? "Prioritize natural grammar, context-aware phrasing, technical/historical accuracy, and consistent terminology." : "Prioritize clear, accurate, concise translation preserving exact paragraph structure.";
            const glossaryText = Array.isArray(glossary) && glossary.length > 0 ? glossary.slice(0, 30).map((g) => `- "${g.source}" -> "${g.target}"`).join("\n") : "";
            const contextText = Array.isArray(previousContext) && previousContext.length > 0 ? previousContext.slice(-2).join("\n") : "";
            const systemInstruction = [
              `You are a professional literary and technical book translator translating from ${srcMeta.name} (${srcMeta.code}) into ${tgtMeta.name} (${tgtMeta.nativeName}, ${tgtMeta.code}).`,
              qualityInstruction,
              "Strict rules:",
              "1. Return a 1-to-1 translation for every item id provided, in exact order, without merging, splitting, skipping, or inventing sentences.",
              "2. Keep character names consistent with the glossary; do not randomly localize established proper nouns unless standard.",
              "3. Preserve numbers, dates, citations, footnote markers, and punctuation naturally in the target script.",
              tgtMeta.dir === "rtl" ? `4. Format all ${tgtMeta.name} prose cleanly for right-to-left (RTL) reading.` : `4. Format all ${tgtMeta.name} prose cleanly for left-to-right (LTR) reading.`
            ].join("\n");
            const userPrompt = [
              bookTitle ? `Book title: ${bookTitle}` : "",
              glossaryText ? `Approved Glossary:
${glossaryText}` : "",
              contextText ? `Preceding Context (reference only, do not include in output):
${contextText}` : "",
              `Segments to translate (JSON):
${JSON.stringify(sanitizedBlocks)}`
            ].filter(Boolean).join("\n\n");
            const response = await withRetry(
              () => ai.models.generateContent({
                model: useLiteraryModel ? TRANSLATION_MODEL : FAST_TRANSLATION_MODEL,
                contents: userPrompt,
                config: {
                  systemInstruction,
                  thinkingConfig: { thinkingLevel },
                  responseMimeType: "application/json",
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      items: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            id: { type: Type.STRING },
                            translatedText: { type: Type.STRING }
                          },
                          required: ["id", "translatedText"]
                        }
                      },
                      glossaryAdditions: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            source: { type: Type.STRING },
                            target: { type: Type.STRING }
                          },
                          required: ["source", "target"]
                        }
                      }
                    },
                    required: ["items", "glossaryAdditions"]
                  }
                }
              })
            );
            const parsed = parseModelJson(response.text || "{}");
            const items = Array.isArray(parsed.items) ? parsed.items : [];
            const check = validateTranslationBatch(
              sanitizedBlocks.map((b) => ({ id: b.id, text: b.text })),
              items
            );
            if (!check.valid) {
              throw new Error(check.error || "Incomplete translation batch returned.");
            }
            const result2 = {
              items: sanitizedBlocks.map((b) => ({ id: b.id, translatedText: check.map[b.id] })),
              glossaryAdditions: Array.isArray(parsed.glossaryAdditions) ? parsed.glossaryAdditions.slice(0, 12) : []
            };
            setBoundedCache(translationCache, cacheKey, result2, MAX_TRANSLATION_CACHE);
            return result2;
          } catch (geminiErr) {
            const errStatus = Number(geminiErr?.status || 0);
            if (errStatus === 400 || errStatus === 401 || errStatus === 403 || errStatus === 404 || errStatus === 429) {
              geminiTranslateCooldownUntil = Date.now() + 5 * 6e4;
            }
            console.warn(
              "[Translate] Gemini failed, switching to free fallback:",
              geminiErr instanceof Error ? geminiErr.message : geminiErr
            );
          }
        }
        const freeResult = await translateBlocksFree({
          blocks: sanitizedBlocks,
          sourceLanguage: sourceLanguage === "auto" ? "auto" : srcMeta.code,
          targetLanguage: tgtMeta.code
        });
        const result = {
          items: freeResult.items,
          glossaryAdditions: []
        };
        setBoundedCache(translationCache, cacheKey, result, MAX_TRANSLATION_CACHE);
        return result;
      })();
      inflightTranslations.set(cacheKey, pending);
    }
    try {
      const result = await pending;
      res.json({
        ...result,
        targetLanguage: tgtMeta.code,
        dir: tgtMeta.dir,
        provider: ai ? "gemini_or_free" : "free_gtx",
        cached: false
      });
    } catch (err) {
      const mapped = mapAiError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    } finally {
      inflightTranslations.delete(cacheKey);
    }
  });
  app.post("/api/ai/tts", async (req, res) => {
    const auth = await verifyCallerAuth(req);
    if (!auth.ok) return res.status(auth.status || 401).json({ error: auth.message });
    if (!checkRateLimit(auth.callerId, auth.isGuest ? GUEST_RATE_LIMIT_MAX_REQ : RATE_LIMIT_MAX_REQ)) {
      return res.status(429).json({ error: "Too many audio generation requests. Please pause briefly.", code: "RATE_LIMITED" });
    }
    const ai = getGenAiClient();
    if (!ai) {
      return res.status(503).json({
        error: "AI audiobook narration requires a GEMINI_API_KEY configured in Settings > Secrets.",
        code: "AI_NOT_CONFIGURED"
      });
    }
    if (Date.now() < geminiTtsCooldownUntil) {
      return res.status(429).json({
        error: "Studio AI TTS is temporarily rate-limited; falling back to Device Voice.",
        code: "RATE_LIMITED"
      });
    }
    const {
      text,
      language = "en",
      voiceId = "Kore",
      secondaryVoiceId,
      style = "natural",
      dialogueMode = false
    } = req.body || {};
    const cleanText = typeof text === "string" ? text.trim().slice(0, 1800) : "";
    if (!cleanText) {
      return res.status(400).json({ error: "text is required for speech generation." });
    }
    const langMeta = getLanguageMeta(language);
    const primaryVoice = normalizeVoice(voiceId);
    const altVoice = secondaryVoiceId && secondaryVoiceId !== primaryVoice ? normalizeVoice(secondaryVoiceId) : primaryVoice === "Kore" ? "Puck" : "Kore";
    const styleObj = NARRATION_STYLES.find((s) => s.id === style) ?? NARRATION_STYLES[0];
    const dialogueParts = dialogueMode ? detectDialogueParts(cleanText) : [];
    const useMultiSpeaker = Boolean(
      dialogueMode && dialogueParts.some((p) => p.speaker === "Speaker") && dialogueParts.some((p) => p.speaker === "Narrator")
    );
    const cacheKey = sha256(
      JSON.stringify({
        m: useMultiSpeaker ? TTS_DIALOGUE_MODEL : TTS_STANDARD_MODEL,
        lang: langMeta.code,
        v: primaryVoice,
        v2: useMultiSpeaker ? altVoice : "",
        st: styleObj.id,
        t: cleanText
      })
    );
    const cachedAudio = audioCache.get(cacheKey);
    if (cachedAudio) {
      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("X-Audio-Cache", "HIT");
      return res.send(cachedAudio);
    }
    let pending = inflightTts.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        const stylePrompt = `${styleObj.promptHint} in ${langMeta.name} (${langMeta.nativeName})`;
        let response;
        if (useMultiSpeaker) {
          const parts = dialogueParts.map((part) => ({
            text: `${part.speaker}: ${part.text}`,
            speechMetadata: {
              speaker: part.speaker,
              style: part.speaker === "Speaker" ? `Expressive character dialogue voice in ${langMeta.name}` : stylePrompt
            }
          }));
          response = await withRetry(
            () => ai.models.generateContent({
              model: TTS_DIALOGUE_MODEL,
              contents: [{ role: "user", parts }],
              config: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  multiSpeakerVoiceConfig: {
                    speakerVoiceConfigs: [
                      {
                        speaker: "Narrator",
                        voiceConfig: { prebuiltVoiceConfig: { voiceName: primaryVoice } }
                      },
                      {
                        speaker: "Speaker",
                        voiceConfig: { prebuiltVoiceConfig: { voiceName: altVoice } }
                      }
                    ]
                  }
                }
              }
            })
          );
        } else {
          response = await withRetry(
            () => ai.models.generateContent({
              model: TTS_STANDARD_MODEL,
              contents: [
                {
                  role: "user",
                  parts: [
                    {
                      text: cleanText,
                      speechMetadata: {
                        style: stylePrompt
                      }
                    }
                  ]
                }
              ],
              config: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: primaryVoice }
                  }
                }
              }
            })
          );
        }
        const inline = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        const base64Audio = inline?.data;
        if (!base64Audio) {
          throw new Error("TTS provider returned no audio data for this segment.");
        }
        const wavBuffer = ensurePlayableWavBuffer(Buffer.from(base64Audio, "base64"), inline?.mimeType);
        setBoundedCache(audioCache, cacheKey, wavBuffer, MAX_AUDIO_CACHE);
        return wavBuffer;
      })();
      inflightTts.set(cacheKey, pending);
    }
    try {
      const wavBuffer = await pending;
      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("X-Audio-Cache", "MISS");
      res.send(wavBuffer);
    } catch (err) {
      const mapped = mapAiError(err);
      if (mapped.status === 429 || mapped.status === 401 || mapped.status === 403 || mapped.status === 404) {
        geminiTtsCooldownUntil = Date.now() + (mapped.status === 429 ? 6e4 : 5 * 6e4);
      }
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    } finally {
      inflightTts.delete(cacheKey);
    }
  });
  app.post("/api/ai/tts/preview", async (req, res) => {
    const auth = await verifyCallerAuth(req);
    if (!auth.ok) return res.status(auth.status || 401).json({ error: auth.message });
    if (!checkRateLimit(auth.callerId, auth.isGuest ? GUEST_RATE_LIMIT_MAX_REQ : RATE_LIMIT_MAX_REQ)) {
      return res.status(429).json({ error: "Too many preview requests.", code: "RATE_LIMITED" });
    }
    const ai = getGenAiClient();
    if (!ai) {
      return res.status(503).json({
        error: "Voice previews require GEMINI_API_KEY configured in Settings > Secrets.",
        code: "AI_NOT_CONFIGURED"
      });
    }
    const {
      language = "en",
      voiceId = "Kore",
      style = "natural",
      sampleText: requestedSample
    } = req.body || {};
    const langMeta = getLanguageMeta(language);
    const primaryVoice = normalizeVoice(voiceId);
    const styleObj = NARRATION_STYLES.find((s) => s.id === style) ?? NARRATION_STYLES[0];
    const cleanSample = typeof requestedSample === "string" && requestedSample.trim().length > 0 ? requestedSample.trim().slice(0, 260) : langMeta.previewPhrase;
    const cacheKey = sha256(
      `preview:${TTS_STANDARD_MODEL}:${langMeta.code}:${primaryVoice}:${styleObj.id}:${cleanSample}`
    );
    const cached = audioCache.get(cacheKey);
    if (cached) {
      res.setHeader("Content-Type", "audio/wav");
      return res.send(cached);
    }
    let pending = inflightTts.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        const response = await withRetry(
          () => ai.models.generateContent({
            model: TTS_STANDARD_MODEL,
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: cleanSample,
                    speechMetadata: {
                      style: `${styleObj.promptHint} in ${langMeta.name}`
                    }
                  }
                ]
              }
            ],
            config: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: primaryVoice }
                }
              }
            }
          })
        );
        const inline = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        const base64Audio = inline?.data;
        if (!base64Audio) {
          throw new Error("Unable to generate voice preview.");
        }
        const wavBuffer = ensurePlayableWavBuffer(Buffer.from(base64Audio, "base64"), inline?.mimeType);
        setBoundedCache(audioCache, cacheKey, wavBuffer, MAX_AUDIO_CACHE);
        return wavBuffer;
      })();
      inflightTts.set(cacheKey, pending);
    }
    try {
      const wavBuffer = await pending;
      res.setHeader("Content-Type", "audio/wav");
      res.send(wavBuffer);
    } catch (err) {
      const mapped = mapAiError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    } finally {
      inflightTts.delete(cacheKey);
    }
  });
  const distDir = path10.resolve(process.cwd(), "dist");
  const hasBuiltClient = fs11.existsSync(path10.join(distDir, "index.html"));
  const isTsxProcess = process.execArgv.some((arg) => arg.includes("tsx"));
  const isAiStudioDevPreview = Boolean(process.env.K_SERVICE?.startsWith("ais-dev-"));
  const isDevViteMode = process.env.NODE_ENV !== "production" && (process.env.NODE_ENV === "development" || isTsxProcess || isAiStudioDevPreview || !hasBuiltClient);
  let viteMounted = false;
  if (isDevViteMode) {
    try {
      const { createServer: createViteServer } = await import("vite");
      const disableHmr = process.env.DISABLE_HMR === "true" || isAiStudioDevPreview;
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: disableHmr ? false : void 0,
          watch: disableHmr ? null : void 0
        },
        appType: "spa"
      });
      app.use(vite.middlewares);
      viteMounted = true;
    } catch (err) {
      console.error("[SHA-VERSE Server] Failed to initialize Vite dev middleware:", err);
      viteMounted = false;
    }
  }
  if (!viteMounted) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
      const indexHtml = path10.join(distDir, "index.html");
      if (fs11.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Build not found");
      }
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[SHA-VERSE Server] Listening on http://0.0.0.0:${PORT}`);
  });
}
void startServer();
export {
  startServer
};
