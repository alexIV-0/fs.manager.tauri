// ⚠️  АВТО-ГЕНЕРАЦИЯ — не редактируй. Источник: jsx/_playground/playground.js
//     dev-скрипт: autoNews(sw). Пересобирается на yarn jsx:watch / jsx:play.

"object"!=typeof JSON&&(JSON={}),function(){"use strict";var rx_one=/^[\],:{}\s]*$/,rx_two=/\\(?:["\\\/bfnrt]|u[0-9a-fA-F]{4})/g,rx_three=/"[^"\\\n\r]*"|true|false|null|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?/g,rx_four=/(?:^|:|,)(?:\s*\[)+/g,rx_escapable=/[\\\"\u0000-\u001f\u007f-\u009f\u00ad\u0600-\u0604\u070f\u17b4\u17b5\u200c-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufff0-\uffff]/g,rx_dangerous=/[\u0000\u00ad\u0600-\u0604\u070f\u17b4\u17b5\u200c-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufff0-\uffff]/g,gap,indent,meta,rep;function f(t){return t<10?"0"+t:t}function this_value(){return this.valueOf()}function quote(t){return rx_escapable.lastIndex=0,rx_escapable.test(t)?'"'+t.replace(rx_escapable,function(t){var e=meta[t];return"string"==typeof e?e:"\\u"+("0000"+t.charCodeAt(0).toString(16)).slice(-4)})+'"':'"'+t+'"'}function str(t,e){var r,n,o,u,f,a=gap,i=e[t];switch(i&&"object"==typeof i&&"function"==typeof i.toJSON&&(i=i.toJSON(t)),"function"==typeof rep&&(i=rep.call(e,t,i)),typeof i){case"string":return quote(i);case"number":return isFinite(i)?String(i):"null";case"boolean":case"null":return String(i);case"object":if(!i)return"null";if(gap+=indent,f=[],"[object Array]"===Object.prototype.toString.apply(i)){for(u=i.length,r=0;r<u;r+=1)f[r]=str(r,i)||"null";return o=0===f.length?"[]":gap?"[\n"+gap+f.join(",\n"+gap)+"\n"+a+"]":"["+f.join(",")+"]",gap=a,o}if(rep&&"object"==typeof rep)for(u=rep.length,r=0;r<u;r+=1)"string"==typeof rep[r]&&(o=str(n=rep[r],i))&&f.push(quote(n)+(gap?": ":":")+o);else for(n in i)Object.prototype.hasOwnProperty.call(i,n)&&(o=str(n,i))&&f.push(quote(n)+(gap?": ":":")+o);return o=0===f.length?"{}":gap?"{\n"+gap+f.join(",\n"+gap)+"\n"+a+"}":"{"+f.join(",")+"}",gap=a,o}}"function"!=typeof Date.prototype.toJSON&&(Date.prototype.toJSON=function(){return isFinite(this.valueOf())?this.getUTCFullYear()+"-"+f(this.getUTCMonth()+1)+"-"+f(this.getUTCDate())+"T"+f(this.getUTCHours())+":"+f(this.getUTCMinutes())+":"+f(this.getUTCSeconds())+"Z":null},Boolean.prototype.toJSON=this_value,Number.prototype.toJSON=this_value,String.prototype.toJSON=this_value),"function"!=typeof JSON.stringify&&(meta={"\b":"\\b","\t":"\\t","\n":"\\n","\f":"\\f","\r":"\\r",'"':'\\"',"\\":"\\\\"},JSON.stringify=function(t,e,r){var n;if(gap="",indent="","number"==typeof r)for(n=0;n<r;n+=1)indent+=" ";else"string"==typeof r&&(indent=r);if(rep=e,e&&"function"!=typeof e&&("object"!=typeof e||"number"!=typeof e.length))throw new Error("JSON.stringify");return str("",{"":t})}),"function"!=typeof JSON.parse&&(JSON.parse=function(text,reviver){var j;function walk(t,e){var r,n,o=t[e];if(o&&"object"==typeof o)for(r in o)Object.prototype.hasOwnProperty.call(o,r)&&(void 0!==(n=walk(o,r))?o[r]=n:delete o[r]);return reviver.call(t,e,o)}if(text=String(text),rx_dangerous.lastIndex=0,rx_dangerous.test(text)&&(text=text.replace(rx_dangerous,function(t){return"\\u"+("0000"+t.charCodeAt(0).toString(16)).slice(-4)})),rx_one.test(text.replace(rx_two,"@").replace(rx_three,"]").replace(rx_four,"")))return j=eval("("+text+")"),"function"==typeof reviver?walk({"":j},""):j;throw new SyntaxError("JSON.parse")})}();

// jsx/utils/assertFinite.ts
function assertFinite(_value, _name) {
    if (typeof _value != "number" || isNaN(_value) || !isFinite(_value)) {
        throw new Error(_name + " = " + _value + " \u2014 \u043E\u0436\u0438\u0434\u0430\u043B\u043E\u0441\u044C \u043A\u043E\u043D\u0435\u0447\u043D\u043E\u0435 \u0447\u0438\u0441\u043B\u043E");
    }
    return _value;
}
// jsx/utils/aep/clearRenderQueue.ts
function clearRenderQueue() {
    var renderQueue = app.project.renderQueue;
    while (renderQueue.items.length > 0) {
        renderQueue.items[1].remove();
    }
}
// jsx/utils/strings/splitRespectingQuotes.ts
function splitRespectingQuotes(_value, _sep) {
    var sep = typeof _sep == "string" && _sep.length > 0 ? _sep.charAt(0) : ",";
    var parts = [];
    var current = "";
    var inQuotes = false;
    var escaped = false;
    for (var i = 0; i < _value.length; i++) {
        var ch = _value.charAt(i);
        if (escaped) {
            current += ch;
            escaped = false;
            continue;
        }
        if (ch == "\\") {
            current += ch;
            escaped = true;
            continue;
        }
        if (ch == '"') {
            inQuotes = !inQuotes;
            current += ch;
            continue;
        }
        if (ch == sep && !inQuotes) {
            parts.push(current);
            current = "";
            continue;
        }
        current += ch;
    }
    parts.push(current);
    return parts;
}
// jsx/utils/strings/trimStr.ts
function trimStr(_value) {
    if (typeof _value != "string") {
        return _value;
    }
    return _value.replace(/^[\s ]+/, "").replace(/[\s ]+$/, "");
}
// jsx/utils/strings/unquote.ts
function unquote(_value) {
    if (typeof _value != "string" || _value.length < 2) {
        return _value;
    }
    if (_value.charAt(0) != '"' || _value.charAt(_value.length - 1) != '"') {
        return _value;
    }
    var inner = _value.substring(1, _value.length - 1);
    return inner.replace(/\\(["\\])/g, "$1");
}
// jsx/utils/color/hexToAeColor.ts
function hexToAeColor(_hex) {
    if (!isHexColor(_hex)) {
        return null;
    }
    var red = parseInt(_hex.substring(1, 3), 16) / 255;
    var green = parseInt(_hex.substring(3, 5), 16) / 255;
    var blue = parseInt(_hex.substring(5, 7), 16) / 255;
    return [red, green, blue];
}
function isHexColor(_value) {
    if (typeof _value != "string" || _value.length != 7 || _value.charAt(0) != "#") {
        return false;
    }
    for (var i = 1; i < 7; i++) {
        var ch = _value.charAt(i).toLowerCase();
        var isDigit = ch >= "0" && ch <= "9";
        var isAf = ch >= "a" && ch <= "f";
        if (!isDigit && !isAf) {
            return false;
        }
    }
    return true;
}
// jsx/utils/strings/parseTextMarkup.ts
function parseTextMarkup(_source) {
    var text = "";
    var ranges = [];
    var i = 0;
    while (i < _source.length) {
        var ch = _source.charAt(i);
        if (ch == "\\") {
            var next = i + 1 < _source.length ? _source.charAt(i + 1) : "";
            if (next != "" && isSpecialChar(next)) {
                text += next;
                i += 2;
                continue;
            }
            text += ch;
            i += 1;
            continue;
        }
        if (ch == "<") {
            var close = findFragmentEnd(_source, i);
            var propsEnd = close >= 0 ? findPropsEnd(_source, close + 1) : -1;
            if (close >= 0 && propsEnd >= 0) {
                var fragment = unescapeText(_source.substring(i + 1, close));
                var props = parseProps(_source.substring(close + 2, propsEnd));
                if (fragment.length > 0) {
                    if (hasProps(props)) {
                        ranges.push({ start: text.length, length: fragment.length, props: props });
                    }
                    text += fragment;
                }
                i = propsEnd + 1;
                continue;
            }
        }
        text += ch;
        i += 1;
    }
    return { text: text, ranges: ranges };
}
function hasVisualProps(_ranges) {
    for (var i = 0; i < _ranges.length; i++) {
        var props = _ranges[i].props;
        if (props.color || props.scale || props.bold || props.italic) {
            return true;
        }
    }
    return false;
}
function parseProps(_body) {
    var props = {};
    var parts = splitRespectingQuotes(_body, ",");
    for (var i = 0; i < parts.length; i++) {
        parseProp(parts[i], props);
    }
    return props;
}
function parseProp(_raw, _into) {
    var value = trimStr(_raw);
    if (value.length == 0) {
        return;
    }
    var lower = value.toLowerCase();
    if (lower == "bold") {
        _into.bold = true;
        return;
    }
    if (lower == "italic") {
        _into.italic = true;
        return;
    }
    if (value.charAt(0) == "#") {
        if (isHexColor(value)) {
            _into.color = value.toUpperCase();
        }
        return;
    }
    if (lower.charAt(0) == "x") {
        var scale = parseFloat(value.substring(1));
        if (!isNaN(scale) && isFinite(scale) && scale > 0) {
            _into.scale = scale;
        }
        return;
    }
    if (value.charAt(0) == '"' && value.charAt(value.length - 1) == '"') {
        _into.note = unquote(value);
    }
}
function findFragmentEnd(_source, _open) {
    var escaped = false;
    for (var i = _open + 1; i < _source.length; i++) {
        var ch = _source.charAt(i);
        if (escaped) {
            escaped = false;
            continue;
        }
        if (ch == "\\") {
            escaped = true;
            continue;
        }
        if (ch == ">" && _source.charAt(i + 1) == "[") {
            return i;
        }
    }
    return -1;
}
function findPropsEnd(_source, _open) {
    var inQuotes = false;
    var escaped = false;
    for (var i = _open + 1; i < _source.length; i++) {
        var ch = _source.charAt(i);
        if (escaped) {
            escaped = false;
            continue;
        }
        if (ch == "\\") {
            escaped = true;
            continue;
        }
        if (ch == '"') {
            inQuotes = !inQuotes;
            continue;
        }
        if (ch == "]" && !inQuotes) {
            return i;
        }
    }
    return -1;
}
function isSpecialChar(_ch) {
    return _ch == "<" || _ch == ">" || _ch == "[" || _ch == "]" || _ch == "\\";
}
function hasProps(_props) {
    for (var key in _props) {
        if (_props.hasOwnProperty(key)) {
            return true;
        }
    }
    return false;
}
function unescapeText(_value) {
    var out = "";
    var escaped = false;
    for (var i = 0; i < _value.length; i++) {
        var ch = _value.charAt(i);
        if (escaped) {
            out += ch;
            escaped = false;
            continue;
        }
        if (ch == "\\") {
            escaped = true;
            continue;
        }
        out += ch;
    }
    return out;
}
// jsx/utils/aep/buildTextStyleExpression.ts
function buildTextStyleExpression(_ranges) {
    var lines = [];
    if (!hasVisualProps(_ranges)) {
        return "";
    }
    lines.push("var st = text.sourceText.style;");
    lines.push("var baseSize = st.fontSize;");
    for (var i = 0; i < _ranges.length; i++) {
        var range = _ranges[i];
        var props = range.props;
        var pos = ", " + range.start + ", " + range.length + ")";
        if (typeof props.note == "string" && props.note.length > 0) {
            lines.push("// \u0442\u0435\u0433: " + oneLine(props.note));
        }
        if (props.color) {
            var rgb = hexToAeColor(props.color);
            if (rgb) {
                lines.push("st = st.setFillColor(" + colorLiteral(rgb) + pos + ";");
                lines.push("st = st.setApplyFill(true" + pos + ";");
            }
        }
        if (props.scale) {
            lines.push("st = st.setFontSize(baseSize * " + formatNumber(props.scale) + pos + ";");
        }
        if (props.bold) {
            lines.push("st = st.setFauxBold(true" + pos + ";");
        }
        if (props.italic) {
            lines.push("st = st.setFauxItalic(true" + pos + ";");
        }
    }
    lines.push("st;");
    return lines.join("\n");
}
function colorLiteral(_rgb) {
    return "[" + formatNumber(_rgb[0]) + ", " + formatNumber(_rgb[1]) + ", " + formatNumber(_rgb[2]) + "]";
}
function formatNumber(_value) {
    return String(Math.round(_value * 1e4) / 1e4);
}
function oneLine(_value) {
    return _value.replace(/[\r\n]+/g, " ");
}
// jsx/utils/aep/setStyledTextInLayer.ts
function setStyledTextInLayer(_layer, _text) {
    if (typeof _text != "string" || _text.length == 0) {
        return false;
    }
    var parsed = parseTextMarkup(_text);
    var sourceText = _layer.property("Source Text");
    var textDoc = sourceText.value;
    textDoc.text = parsed.text;
    sourceText.setValue(textDoc);
    sourceText.expression = buildTextStyleExpression(parsed.ranges);
    return true;
}
// jsx/utils/time/convertMsToTimeWithFPS.ts
function convertMsToTimeWithFPS(_ms, _fps) {
    var seconds = _ms / 1e3;
    var frameDuration = 1 / _fps;
    var frames = Math.round(seconds / frameDuration);
    var roundedSeconds = frames * frameDuration;
    return roundedSeconds;
}
// jsx/utils/aep/setTitlesByTimings.ts
function setTitlesByTimings(_titleLay, _cues, _animLay, _textField) {
    var textField = typeof _textField == "undefined" ? "t" : _textField;
    var fps = _titleLay.containingComp.frameRate;
    var lastEnd = 0;
    for (var i = 0; i < _cues.length; i++) {
        var cue = _cues[i];
        var startTime = convertMsToTimeWithFPS(cue.from, fps);
        var outPoint = convertMsToTimeWithFPS(cue.to, fps);
        var text = cue[textField];
        var curTitle = _titleLay.duplicate();
        curTitle.text.sourceText.setValue(text);
        curTitle.startTime = startTime;
        curTitle.outPoint = outPoint;
        curTitle.moveToBeginning();
        if (_animLay) {
            var curAnim = _animLay.duplicate();
            curAnim.text.sourceText.setValue(text);
            curAnim.startTime = startTime;
            curAnim.outPoint = outPoint;
            curAnim.moveAfter(curTitle);
        }
        lastEnd = outPoint;
    }
    return lastEnd;
}
// jsx/utils/aep/closeProject.ts
function closeProject() {
    app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    app.purge(PurgeTarget.ALL_CACHES);
}
// jsx/utils/prototips/addIndexOf.ts
function addIndexOf() {
    Array.prototype.indexOf = function (elem) {
        for (var i = 0; i < this.length; i++) {
            if (this[i] == elem) {
                return i;
            }
        }
        return -1;
    };
}
// jsx/utils/aep/groupByComment.ts
function groupByComment(_count, _getAt, _commentArr) {
    if (typeof [].indexOf !== "function") {
        addIndexOf();
    }
    var returnArr = {};
    for (var k = 0; k < _commentArr.length; k++) {
        returnArr[_commentArr[k]] = [];
    }
    for (var i = 1; i <= _count; i++) {
        var element = _getAt(i);
        var index = _commentArr.indexOf(element.comment);
        if (index != -1) {
            returnArr[_commentArr[index]].push(element);
        }
    }
    return returnArr;
}
// jsx/utils/aep/findItemInProjectWinByComment.ts
function findItemInProjectWinByComment(_commentArr) {
    return groupByComment(app.project.numItems, function (i) {
        return app.project.item(i);
    }, _commentArr);
}
// jsx/utils/aep/findLayerInCompByComment.ts
function findLayerInCompByComment(_comp, _commentArr) {
    return groupByComment(_comp.numLayers, function (i) {
        return _comp.layer(i);
    }, _commentArr);
}
// jsx/utils/fs/cleanName.ts
function cleanName(_name) {
    var out = "";
    for (var i = 0; i < _name.length; i++) {
        var ch = _name.charAt(i);
        var code = _name.charCodeAt(i);
        if (code >= 55296 && code <= 57343) {
            continue;
        }
        if (ch == " " || ch == "[" || ch == "]" || ch == "(" || ch == ")" || ch == "." || ch == "_" || ch == "-") {
            out += ch;
            continue;
        }
        if (code >= 48 && code <= 57 || code >= 65 && code <= 90 || code >= 97 && code <= 122) {
            out += ch;
            continue;
        }
        if (code >= 192) {
            var isSymbol = code >= 8192 && code <= 11263 || // пунктуация, стрелки, мат.символы, значки, дингбаты
                code >= 11776 && code <= 11903 || // дополнительная пунктуация
                code >= 12288 && code <= 12351 || // CJK-символы и пунктуация
                code >= 65024 && code <= 65039 || // variation selectors (модификаторы эмоджи)
                code >= 65520;
            if (!isSymbol) {
                out += ch;
            }
            continue;
        }
    }
    return out;
}
// jsx/utils/aep/tryToImportByName.ts
function tryToImportByName(_path) {
    var folderPath = File(_path).parent;
    var originalName = cleanName(File(_path).displayName);
    var files = Folder(folderPath).getFiles();
    var newF;
    for (var i = 0; i < files.length; i++) {
        var fName = cleanName(files[i].displayName);
        if (fName == originalName) {
            newF = files[i];
            break;
        }
    }
    return newF;
}
// jsx/utils/aep/importFile.ts
function importFile(_path, _type) {
    if (typeof _path != "string" || _path == "") {
        return false;
    }
    if (typeof _type == "undefined") {
        _type = "FOOTAGE";
    }
    var newFile;
    var importOptions;
    try {
        importOptions = new ImportOptions(File(_path));
    }
    catch (e) {
        if (_type == "FOOTAGE") {
            newFile = tryToImportByName(_path);
            if (!newFile) {
                return false;
            }
            importOptions = new ImportOptions(newFile);
        }
        else {
            return false;
        }
    }
    if (!importOptions || !importOptions.canImportAs(ImportAsType[_type])) {
        return false;
    }
    newFile = app.project.importFile(importOptions);
    if (_type == "PROJECT") {
        var regEx = /\.aep$/i;
        for (var i = 1; i <= app.project.rootFolder.numItems; i++) {
            var item = app.project.rootFolder.item(i);
            if (item instanceof FolderItem && regEx.test(item.name)) {
                newFile = item;
                break;
            }
        }
    }
    return newFile;
}
// jsx/utils/aep/manyImportFile.ts
function manyImportFile(_arr) {
    var filesArr = [];
    var problemsArr = [];
    for (var i = 0; i < _arr.length; i++) {
        var item = _arr[i];
        var curFile = importFile(item, "FOOTAGE");
        if (!curFile) {
            problemsArr.push("\u043D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0438\u043C\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0444\u0430\u0439\u043B: " + item);
            continue;
        }
        filesArr.push(curFile);
    }
    return { files: filesArr, problems: problemsArr };
}
// jsx/utils/prototips/isArray.ts
function isArray(_element) {
    return _element instanceof Array;
}
// jsx/utils/randomGen/normalizeRange.ts
function normalizeRange(_min, _max) {
    var min = _min;
    var max = _max;
    if (typeof _max == "undefined") {
        max = _min;
        min = 0;
    }
    if (max < min) {
        var temp = max;
        max = min;
        min = temp;
    }
    return { min: min, max: max };
}
// jsx/utils/randomGen/getRandomInt.ts
function getRandomInt(_min, _max) {
    var range = normalizeRange(_min, _max);
    var min = Math.round(range.min);
    var max = Math.round(range.max);
    if (max < min) {
        var temp = max;
        max = min;
        min = temp;
    }
    if (min === max) {
        return min;
    }
    return Math.floor(Math.random() * (max - min + 1)) + min;
}
// jsx/utils/randomGen/getDurationInSeconds.ts
function getDurationInSeconds(_rand, _fps) {
    var minVal = 0;
    var maxVal = 0;
    if (isArray(_rand)) {
        if (_rand.length === 1) {
            minVal = 0;
            maxVal = _rand[0];
        }
        else if (_rand.length >= 2) {
            minVal = _rand[0];
            maxVal = _rand[1];
        }
    }
    else {
        minVal = 0;
        maxVal = _rand;
    }
    if (maxVal < minVal) {
        var tmp = maxVal;
        maxVal = minVal;
        minVal = tmp;
    }
    if (minVal === maxVal) {
        return minVal;
    }
    var minFrame = minVal * _fps;
    var maxFrame = maxVal * _fps;
    var randNum = getRandomInt(minFrame, maxFrame);
    var sec = randNum / _fps;
    return sec;
}
// jsx/utils/time/snapToFrame.ts
function snapToFrame(_time, _fps) {
    return Math.round(_time * _fps) / _fps;
}
// jsx/utils/aep/easeKeyAtIndex.ts
function easeKeyAtIndex(_property, _keyIndex, _easeIn, _easeOut) {
    var easeOut = typeof _easeOut == "undefined" ? _easeIn : _easeOut;
    var count = easeCountFor(_property);
    var inArr = [];
    var outArr = [];
    for (var i = 0; i < count; i++) {
        inArr.push(_easeIn);
        outArr.push(easeOut);
    }
    _property.setTemporalEaseAtKey(_keyIndex, inArr, outArr);
}
function easeCountFor(_property) {
    if (_property.propertyValueType === PropertyValueType.TwoD) {
        return 2;
    }
    if (_property.propertyValueType === PropertyValueType.ThreeD) {
        return 3;
    }
    return 1;
}
// jsx/utils/aep/scaleCurLayer.ts
function scaleCurLayer(_layer, _scale, _size) {
    if (typeof _scale == "undefined") {
        return null;
    }
    _scale = !isNaN(Number(_scale)) ? Number(_scale) : _scale;
    var newScale = 100;
    switch (typeof _scale) {
        case "string":
            var size = {
                width: _layer.containingComp.width,
                height: _layer.containingComp.height
            };
            if (typeof _size != "undefined") {
                size.width = _size[0];
                size.height = _size[1];
            }
            if (_scale == "fit" || _scale == "fill") {
                var sWidth = size.width / _layer.width * 100;
                var sHeight = size.height / _layer.height * 100;
                newScale = _scale == "fit" ? Math.min(sWidth, sHeight) : Math.max(sWidth, sHeight);
            }
            else {
                var axis = String(_scale).toLowerCase();
                if (axis != "width" && axis != "height") {
                    return null;
                }
                newScale = size[axis] / _layer[axis] * 100;
            }
            break;
        case "number":
            newScale = _layer.containingComp.height * _scale / _layer.width;
            break;
    }
    if (!isFinite(newScale)) {
        return null;
    }
    _layer.transform.scale.setValue([newScale, newScale]);
    return newScale;
}
// jsx/utils/aep/panLayerInComp.ts
function panLayerInComp(_layer, _comp, _edgeRange, _influenceRange) {
    var edgeRange = typeof _edgeRange == "undefined" ? [0.5, 2.5] : _edgeRange;
    var influenceRange = typeof _influenceRange == "undefined" ? [35, 45] : _influenceRange;
    var scalePercent = scaleCurLayer(_layer, "fill");
    if (scalePercent === null) {
        return;
    }
    var layW = _layer.width * scalePercent / 100;
    var layH = _layer.height * scalePercent / 100;
    var overflowX = layW - _comp.width;
    var overflowY = layH - _comp.height;
    var centerX = _comp.width / 2;
    var centerY = _comp.height / 2;
    var isHorizontal = overflowX > overflowY;
    var room = isHorizontal ? overflowX : overflowY;
    if (room < 1) {
        _layer.transform.position.setValue([centerX, centerY]);
        return;
    }
    var half = room / 2;
    var fromFirstEdge = getRandomInt(1) === 0;
    var shift = fromFirstEdge ? half : -half;
    var fromPos = isHorizontal ? [centerX + shift, centerY] : [centerX, centerY + shift];
    var toPos = isHorizontal ? [centerX - shift, centerY] : [centerX, centerY - shift];
    var startTime = getDurationInSeconds(edgeRange, _comp.frameRate);
    var endTime = _comp.duration - getDurationInSeconds(edgeRange, _comp.frameRate);
    if (endTime - startTime < _comp.frameDuration) {
        startTime = snapToFrame(_comp.duration * 0.2, _comp.frameRate);
        endTime = snapToFrame(_comp.duration * 0.8, _comp.frameRate);
    }
    var position = _layer.transform.position;
    setPanKey(position, startTime, fromPos, influenceRange);
    setPanKey(position, endTime, toPos, influenceRange);
}
function setPanKey(_property, _time, _value, _influenceRange) {
    var influence = getRandomInt(_influenceRange[0], _influenceRange[1]);
    var ease = new KeyframeEase(0, influence);
    _property.setValueAtTime(_time, _value);
    var keyIndex = _property.numKeys;
    easeKeyAtIndex(_property, keyIndex, ease);
    _property.setInterpolationTypeAtKey(keyIndex, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);
}
// jsx/utils/fs/path/_core.ts
var CHAR_DOT = 46;
var CHAR_FORWARD_SLASH = 47;
var CHAR_BACKWARD_SLASH = 92;
var CHAR_COLON = 58;
var CHAR_UPPERCASE_A = 65;
var CHAR_UPPERCASE_Z = 90;
var CHAR_LOWERCASE_A = 97;
var CHAR_LOWERCASE_Z = 122;
function isWindowsOS() {
    return ("" + $.os).match(/Windows/) != null;
}
var IS_WIN = isWindowsOS();
var SEP = IS_WIN ? "\\" : "/";
function isSep(code) {
    if (IS_WIN) {
        return code === CHAR_FORWARD_SLASH || code === CHAR_BACKWARD_SLASH;
    }
    return code === CHAR_FORWARD_SLASH;
}
function isWinDeviceRoot(code) {
    return code >= CHAR_UPPERCASE_A && code <= CHAR_UPPERCASE_Z || code >= CHAR_LOWERCASE_A && code <= CHAR_LOWERCASE_Z;
}
function validateString(value, name) {
    if (typeof value !== "string") {
        throw new Error('The "' + name + '" argument must be of type string. Received ' + typeof value);
    }
}
function normalizeString(path, allowAboveRoot) {
    var res = "";
    var lastSegmentLength = 0;
    var lastSlash = -1;
    var dots = 0;
    var code = 0;
    for (var i = 0; i <= path.length; ++i) {
        if (i < path.length) {
            code = path.charCodeAt(i);
        }
        else if (isSep(code)) {
            break;
        }
        else {
            code = CHAR_FORWARD_SLASH;
        }
        if (isSep(code)) {
            if (lastSlash === i - 1 || dots === 1) {
            }
            else if (dots === 2) {
                if (res.length < 2 || lastSegmentLength !== 2 || res.charCodeAt(res.length - 1) !== CHAR_DOT || res.charCodeAt(res.length - 2) !== CHAR_DOT) {
                    if (res.length > 2) {
                        var lastSlashIndex = res.lastIndexOf(SEP);
                        if (lastSlashIndex === -1) {
                            res = "";
                            lastSegmentLength = 0;
                        }
                        else {
                            res = res.slice(0, lastSlashIndex);
                            lastSegmentLength = res.length - 1 - res.lastIndexOf(SEP);
                        }
                        lastSlash = i;
                        dots = 0;
                        continue;
                    }
                    else if (res.length !== 0) {
                        res = "";
                        lastSegmentLength = 0;
                        lastSlash = i;
                        dots = 0;
                        continue;
                    }
                }
                if (allowAboveRoot) {
                    res += res.length > 0 ? SEP + ".." : "..";
                    lastSegmentLength = 2;
                }
            }
            else {
                if (res.length > 0) {
                    res += SEP + path.slice(lastSlash + 1, i);
                }
                else {
                    res = path.slice(lastSlash + 1, i);
                }
                lastSegmentLength = i - lastSlash - 1;
            }
            lastSlash = i;
            dots = 0;
        }
        else if (code === CHAR_DOT && dots !== -1) {
            ++dots;
        }
        else {
            dots = -1;
        }
    }
    return res;
}
// jsx/utils/fs/path/pathBasename.ts
function pathBasename(path, suffix) {
    if (suffix !== void 0) {
        validateString(suffix, "suffix");
    }
    validateString(path, "path");
    var start = 0;
    var end = -1;
    var matchedSlash = true;
    var i;
    if (IS_WIN && path.length >= 2 && isWinDeviceRoot(path.charCodeAt(0)) && path.charCodeAt(1) === CHAR_COLON) {
        start = 2;
    }
    if (suffix !== void 0 && suffix.length > 0 && suffix.length <= path.length) {
        if (suffix === path) {
            return "";
        }
        var extIdx = suffix.length - 1;
        var firstNonSlashEnd = -1;
        for (i = path.length - 1; i >= start; --i) {
            var code = path.charCodeAt(i);
            if (isSep(code)) {
                if (!matchedSlash) {
                    start = i + 1;
                    break;
                }
            }
            else {
                if (firstNonSlashEnd === -1) {
                    matchedSlash = false;
                    firstNonSlashEnd = i + 1;
                }
                if (extIdx >= 0) {
                    if (code === suffix.charCodeAt(extIdx)) {
                        if (--extIdx === -1) {
                            end = i;
                        }
                    }
                    else {
                        extIdx = -1;
                        end = firstNonSlashEnd;
                    }
                }
            }
        }
        if (start === end) {
            end = firstNonSlashEnd;
        }
        else if (end === -1) {
            end = path.length;
        }
        return path.slice(start, end);
    }
    for (i = path.length - 1; i >= start; --i) {
        if (isSep(path.charCodeAt(i))) {
            if (!matchedSlash) {
                start = i + 1;
                break;
            }
        }
        else if (end === -1) {
            matchedSlash = false;
            end = i + 1;
        }
    }
    if (end === -1) {
        return "";
    }
    return path.slice(start, end);
}
// jsx/utils/fs/path/pathDirname.ts
function pathDirname(path) {
    validateString(path, "path");
    var len = path.length;
    if (len === 0) {
        return ".";
    }
    var code = path.charCodeAt(0);
    if (len === 1) {
        return isSep(code) ? path : ".";
    }
    var rootEnd = -1;
    var offset = 0;
    if (IS_WIN && isWinDeviceRoot(code) && path.charCodeAt(1) === CHAR_COLON) {
        rootEnd = len > 2 && isSep(path.charCodeAt(2)) ? 3 : 2;
        offset = rootEnd;
    }
    else if (isSep(code)) {
        rootEnd = offset = 1;
    }
    var end = -1;
    var matchedSlash = true;
    for (var i = len - 1; i >= offset; --i) {
        if (isSep(path.charCodeAt(i))) {
            if (!matchedSlash) {
                end = i;
                break;
            }
        }
        else {
            matchedSlash = false;
        }
    }
    if (end === -1) {
        if (rootEnd === -1) {
            return ".";
        }
        return path.slice(0, rootEnd);
    }
    if (!IS_WIN && rootEnd === 1 && end === 1 && code === CHAR_FORWARD_SLASH) {
        return "//";
    }
    return path.slice(0, end);
}
// jsx/utils/fs/path/pathExtname.ts
function pathExtname(path) {
    validateString(path, "path");
    var start = 0;
    var startDot = -1;
    var startPart = 0;
    var end = -1;
    var matchedSlash = true;
    var preDotState = 0;
    if (IS_WIN && path.length >= 2 && path.charCodeAt(1) === CHAR_COLON && isWinDeviceRoot(path.charCodeAt(0))) {
        start = startPart = 2;
    }
    for (var i = path.length - 1; i >= start; --i) {
        var code = path.charCodeAt(i);
        if (isSep(code)) {
            if (!matchedSlash) {
                startPart = i + 1;
                break;
            }
            continue;
        }
        if (end === -1) {
            matchedSlash = false;
            end = i + 1;
        }
        if (code === CHAR_DOT) {
            if (startDot === -1) {
                startDot = i;
            }
            else if (preDotState !== 1) {
                preDotState = 1;
            }
        }
        else if (startDot !== -1) {
            preDotState = -1;
        }
    }
    if (startDot === -1 || end === -1 || preDotState === 0 || preDotState === 1 && startDot === end - 1 && startDot === startPart + 1) {
        return "";
    }
    return path.slice(startDot, end);
}
// jsx/utils/fs/path/pathNormalize.ts
function pathNormalize(path) {
    validateString(path, "path");
    var len = path.length;
    if (len === 0) {
        return ".";
    }
    if (!IS_WIN) {
        var isAbs = path.charCodeAt(0) === CHAR_FORWARD_SLASH;
        var trail = path.charCodeAt(len - 1) === CHAR_FORWARD_SLASH;
        path = normalizeString(path, !isAbs);
        if (path.length === 0) {
            if (isAbs) {
                return "/";
            }
            return trail ? "./" : ".";
        }
        if (trail) {
            path += "/";
        }
        return isAbs ? "/" + path : path;
    }
    var rootEnd = 0;
    var device;
    var isAbsW = false;
    var code = path.charCodeAt(0);
    if (len === 1) {
        return isSep(code) ? "\\" : path;
    }
    if (isWinDeviceRoot(code) && path.charCodeAt(1) === CHAR_COLON) {
        device = path.slice(0, 2);
        rootEnd = 2;
        if (len > 2 && isSep(path.charCodeAt(2))) {
            isAbsW = true;
            rootEnd = 3;
        }
    }
    else if (isSep(code)) {
        isAbsW = true;
        rootEnd = 1;
    }
    var tail = rootEnd < len ? normalizeString(path.slice(rootEnd), !isAbsW) : "";
    if (tail.length === 0 && !isAbsW) {
        tail = ".";
    }
    if (tail.length > 0 && isSep(path.charCodeAt(len - 1))) {
        tail += "\\";
    }
    if (device === void 0) {
        return isAbsW ? "\\" + tail : tail;
    }
    return isAbsW ? device + "\\" + tail : device + tail;
}
// jsx/utils/fs/path/pathJoin.ts
function pathJoin() {
    if (arguments.length === 0) {
        return ".";
    }
    var joined;
    for (var i = 0; i < arguments.length; ++i) {
        var arg = arguments[i];
        validateString(arg, "path");
        if (arg.length > 0) {
            if (joined === void 0) {
                joined = arg;
            }
            else {
                joined += SEP + arg;
            }
        }
    }
    if (joined === void 0) {
        return ".";
    }
    return pathNormalize(joined);
}
// jsx/utils/fs/testFileInFolder.ts
function testFileInFolder(_folder, _name) {
    var ext = pathExtname(_name);
    var base = pathBasename(_name, ext);
    var candidate = _name;
    var numm = 0;
    while (new File(pathJoin(_folder, candidate)).exists) {
        numm++;
        candidate = base + "_" + numm + ext;
    }
    return candidate;
}
// jsx/utils/aep/saveProject.ts
function saveProject(_inObj, _addName) {
    var addName = "";
    if (typeof _addName != "undefined") {
        addName = "-" + _addName;
    }
    var folder = pathDirname(_inObj.targetPath);
    var extName = pathExtname(_inObj.targetPath);
    var name = pathBasename(_inObj.targetPath, extName) + addName + ".aep";
    var fileName = testFileInFolder(folder, name);
    var newAEP_file = new File(pathJoin(folder, fileName));
    app.project.save(newAEP_file);
    return newAEP_file.fsName;
}
// jsx/utils/fs/osSep.ts
function osSep() {
    if ($.os.match(/Windows/)) {
        return "\\";
    }
    else if ($.os.match(/Mac/)) {
        return "/";
    }
    else {
        return "/";
    }
}
// jsx/utils/fs/readJsonFile.ts
function readJsonFile(_path) {
    var file = new File(_path);
    if (!file.exists) {
        return null;
    }
    file.encoding = "UTF-8";
    if (!file.open("r")) {
        return null;
    }
    var text = file.read();
    file.close();
    try {
        return JSON.parse(text);
    }
    catch (e) {
        return null;
    }
}
// jsx/utils/time/buildCutPoints.ts
function buildCutPoints(_start, _end, _count, _jitter, _fps) {
    var points = [_start];
    if (_count < 1) {
        points.push(_end);
        return points;
    }
    var span = _end - _start;
    var base = span / _count;
    var minSeg = Math.min(base / 2, 1);
    for (var i = 1; i < _count; i++) {
        var ideal = _start + base * i;
        var shifted = ideal + getRandomInt(-_jitter, _jitter);
        var lowLimit = points[i - 1] + minSeg;
        var highLimit = _end - (_count - i) * minSeg;
        if (shifted < lowLimit) {
            shifted = lowLimit;
        }
        if (shifted > highLimit) {
            shifted = highLimit;
        }
        points.push(snapToFrame(shifted, _fps));
    }
    points.push(_end);
    return points;
}
// jsx/utils/time/normalizeCueTimings.ts
function normalizeCueTimings(_cues, _minDuration) {
    var out = [];
    var prevTo = 0;
    for (var i = 0; i < _cues.length; i++) {
        var cue = _cues[i];
        var from = cue.from;
        var to = cue.to;
        var goesBack = from < prevTo;
        var isEmpty = to <= from;
        if (goesBack || isEmpty) {
            from = prevTo;
            to = nextStartAfter(_cues, i, from);
            if (to === null) {
                to = from + _minDuration;
            }
        }
        if (from < prevTo) {
            from = prevTo;
        }
        if (to <= from) {
            to = from + _minDuration;
        }
        out.push(copyCue(cue, from, to));
        prevTo = to;
    }
    return out;
}
function nextStartAfter(_cues, _index, _from) {
    for (var j = _index + 1; j < _cues.length; j++) {
        if (_cues[j].from > _from) {
            return _cues[j].from;
        }
    }
    return null;
}
function copyCue(_cue, _from, _to) {
    var copy = {};
    for (var key in _cue) {
        if (_cue.hasOwnProperty(key)) {
            copy[key] = _cue[key];
        }
    }
    copy.from = _from;
    copy.to = _to;
    return copy;
}
// jsx/dev/autoNews(sw).ts
function autoNews() {
    var inObj = {
  "clearName": "news 09.24-10.43",
  "curItem": "news 09.24-10.43",
  "findTime": "11.11-15.55",
  "localFolder": "/Users/aleksey.ivanov/Desktop/work-local",
  "mainFolderName": "newMainFolder",
  "mainFolderPath": "/Users/aleksey.ivanov/Desktop/newMainFolder",
  "mainWorkFolder": "/Users/aleksey.ivanov/Desktop/work-local/newMainFolder/autoNews",
  "pathForDelete": "/Users/aleksey.ivanov/Desktop/newMainFolder/autoNews/IN/news 09.24-10.43",
  "projectPathGD": "/Users/aleksey.ivanov/Desktop/newMainFolder/autoNews",
  "typeOfFile": {
    "video": [
      "avi",
      "mov",
      "mp4",
      "mpeg",
      "mpg",
      "m2v",
      "m4v",
      "ts",
      "mxf",
      "wmv",
      "mkv",
      "webm"
    ],
    "audio": [
      "wav",
      "mp3",
      "aac",
      "m4a",
      "flac",
      "ogg",
      "aiff",
      "aif",
      "opus",
      "wma"
    ],
    "image": [
      "jpg",
      "jpeg",
      "png",
      "tiff",
      "tga",
      "pdf",
      "gif",
      "pgf",
      "bmp",
      "webp",
      "svg"
    ],
    "text": [
      "txt",
      "json",
      "md",
      "log",
      "yaml",
      "yml",
      "xml",
      "ini",
      "toml",
      "env"
    ],
    "title": [
      "vtt",
      "lrc",
      "srt"
    ],
    "xlsx": [
      "xlsx",
      "tsv",
      "csv"
    ],
    "aep": [
      "aep"
    ],
    "moho": [
      "moho"
    ],
    "ai": [
      "ai",
      "eps"
    ],
    "psd": [
      "psd",
      "psb"
    ],
    "scripts": [
      "js",
      "jsx",
      "lua"
    ],
    "arhive": [
      "zip",
      "rar",
      "7zip"
    ],
    "doc": [
      "doc",
      "docx"
    ],
    "link": [
      "url"
    ]
  },
  "year": "2026",
  "aeInput": {
    "video": [
      "/Users/aleksey.ivanov/Desktop/work-local/newMainFolder/autoNews/11.11-15.55/original/01 Ведущий - 001_Bilfinger.mp4"
    ],
    "pic": [
      "/Users/aleksey.ivanov/Desktop/work-local/newMainFolder/autoNews/11.11-15.55/original/01 Картинки новостей - 2026-09-24_10-48-22.jpg",
      "/Users/aleksey.ivanov/Desktop/work-local/newMainFolder/autoNews/11.11-15.55/original/02 Картинки новостей - 2026-09-24_10-48-55.jpg",
      "/Users/aleksey.ivanov/Desktop/work-local/newMainFolder/autoNews/11.11-15.55/original/03 Картинки новостей - 2026-09-24_10-49-14.jpg"
    ],
    "newsText": [],
    "title": [
      "/Users/aleksey.ivanov/Desktop/work-local/newMainFolder/autoNews/11.11-15.55/news 09.24-10.43 (normalized).json"
    ],
    "project": [
      "/Users/aleksey.ivanov/Desktop/newMainFolder/autoNews/options/aeProject/project 1 template (v26).aep"
    ],
    "firstPic": [],
    "offset": 100
  },
  "targetPath": "/Users/aleksey.ivanov/Desktop/work-local/newMainFolder/autoNews/11.11-15.55/aeFin/15.55 - news 09.24-10.43 (yBB).43"
};
    closeProject();
    var _S = osSep();
    var projPath = inObj.aeInput.project[0];
    var proj = importFile(projPath, "PROJECT");
    var findComp = findItemInProjectWinByComment(["main", "screen", "title", "newsText"]);
    var mainComp = findComp.main[0];
    var screenComp = findComp.screen[0];
    var titleComp = findComp.title[0];
    var newsTextComp = findComp.newsText[0];
    var video = importFile(inObj.aeInput.video[0], "FOOTAGE");
    if (!(video instanceof FootageItem)) {
        return false;
    }
    var firstPic = importFile(inObj.aeInput.firstPic[0], "FOOTAGE");
    var newsPic = manyImportFile(inObj.aeInput.pic);
    var laysInMain = findLayerInCompByComment(mainComp, ["flash", "music", "finCut", "title", "newsText"]);
    assertFinite(mainComp.frameRate, 'mainComp.frameRate (\u043A\u043E\u043C\u043F\u043E\u0437\u0438\u0446\u0438\u044F \u0441 \u043A\u043E\u043C\u043C\u0435\u043D\u0442\u0430\u0440\u0438\u0435\u043C "main")');
    assertFinite(video.duration, "video.duration");
    var firstCut = assertFinite(getDurationInSeconds([1, 3], mainComp.frameRate), "firstCut");
    var lastCut = assertFinite(getDurationInSeconds([video.duration - 3, video.duration - 1], mainComp.frameRate), "lastCut");
    var videoLay = mainComp.layers.add(video);
    scaleCurLayer(videoLay, "fill");
    videoLay.moveAfter(laysInMain.newsText[0]);
    videoLay.outPoint = firstCut;
    var flash = laysInMain.flash[0];
    flash.startTime = firstCut - mainComp.frameDuration * 11;
    var secondVidCut = mainComp.layers.add(video);
    scaleCurLayer(secondVidCut, "width");
    secondVidCut.inPoint = firstCut;
    secondVidCut.outPoint = lastCut;
    secondVidCut.moveAfter(laysInMain.newsText[0]);
    secondVidCut.transform.position.setValue([mainComp.width / 2, mainComp.height * 0.75 + inObj.aeInput.offset]);
    var lastVidCut = mainComp.layers.add(video);
    scaleCurLayer(lastVidCut, "fill");
    lastVidCut.inPoint = lastCut;
    lastVidCut.moveAfter(laysInMain.newsText[0]);
    laysInMain.newsText[0].outPoint = lastCut;
    laysInMain.finCut[0].startTime = lastCut - (laysInMain.finCut[0].marker.keyTime(1) - laysInMain.finCut[0].startTime);
    if (firstPic) {
        var firstPicLay = mainComp.layers.add(firstPic);
        firstPicLay.moveBefore(videoLay);
        firstPicLay.outPoint = videoLay.outPoint;
        scaleCurLayer(firstPicLay, "fill");
        var randScale = getRandomInt(7, 18);
        var scaleDir = "[s[0],s[1]], [s[0]+" + randScale + ",s[1]+" + randScale + "]";
        if (getRandomInt(100) > 50) {
            scaleDir = "[s[0]+" + randScale + ",s[1]+" + randScale + "],[s[0],s[1]]";
        }
        firstPicLay.transform.scale.expression = "s=transform.scale;\reaseOut(time, inPoint, outPoint, " + scaleDir + ")";
    }
    var newsTextLay = findLayerInCompByComment(newsTextComp, ["text"]).text[0];
    setStyledTextInLayer(newsTextLay, inObj.aeInput.newsText[0]);
    var PIC_JITTER = 2;
    var picItems = newsPic.files;
    var cutPoints = buildCutPoints(firstCut, lastCut, picItems.length, PIC_JITTER, mainComp.frameRate);
    for (var p = 0; p < picItems.length; p++) {
        var segStart = cutPoints[p];
        var segDuration = cutPoints[p + 1] - segStart;
        var picComp = screenComp.duplicate();
        picComp.name = "pic " + (p + 1);
        picComp.duration = segDuration;
        var picLay = picComp.layers.add(picItems[p], segDuration);
        picLay.startTime = 0;
        picLay.inPoint = 0;
        picLay.outPoint = segDuration;
        panLayerInComp(picLay, picComp);
        var picCompLay = mainComp.layers.add(picComp);
        picCompLay.startTime = segStart;
        picCompLay.moveAfter(laysInMain.newsText[0]);
        picCompLay.transform.position.setValue([mainComp.width / 2, mainComp.height / 4]);
    }
    var MIN_CUE_MS = 200;
    titleComp.frameRate = mainComp.frameRate;
    var titleLays = findLayerInCompByComment(titleComp, ["text"]);
    if (titleLays.text.length === 0) {
        throw new Error('\u0432 \u043A\u043E\u043C\u043F\u043E\u0437\u0438\u0446\u0438\u0438 \u0442\u0438\u0442\u0440\u043E\u0432 \u043D\u0435\u0442 \u0441\u043B\u043E\u044F \u0441 \u043A\u043E\u043C\u043C\u0435\u043D\u0442\u0430\u0440\u0438\u0435\u043C "text"');
    }
    var titleSrcLay = titleLays.text[0];
    var titleData = readJsonFile(inObj.aeInput.title[0]);
    if (titleData === null) {
        throw new Error("\u043D\u0435 \u043F\u0440\u043E\u0447\u0438\u0442\u0430\u043B\u0441\u044F JSON \u0442\u0438\u0442\u0440\u043E\u0432: " + inObj.aeInput.title[0]);
    }
    var cues = normalizeCueTimings(titleData.sentences, MIN_CUE_MS);
    var titlesEnd = setTitlesByTimings(titleSrcLay, cues);
    assertFinite(titlesEnd, "titlesEnd (\u043A\u043E\u043D\u0435\u0446 \u043F\u043E\u0441\u043B\u0435\u0434\u043D\u0435\u0433\u043E \u0442\u0438\u0442\u0440\u0430)");
    titleComp.duration = titlesEnd;
    titleSrcLay.remove();
    assertFinite(lastVidCut.outPoint, "lastVidCut.outPoint");
    mainComp.duration = Math.round(lastVidCut.outPoint * mainComp.frameRate) / mainComp.frameRate;
    mainComp.workAreaStart = 0;
    mainComp.workAreaDuration = mainComp.duration;
    clearRenderQueue();
    var RQ = app.project.renderQueue;
    var fileToRender = RQ.items.add(mainComp);
    var outFolder = pathDirname(inObj.targetPath);
    var outName = pathBasename(inObj.targetPath, pathExtname(inObj.targetPath));
    fileToRender.outputModule(1).file = File(pathJoin(outFolder, outName + ".[fileExtension]"));
    var finalFile = [fileToRender.outputModule(1).file.fsName];
    saveProject(inObj);
    RQ.render();
    closeProject();
    return finalFile;
}
/* @AE_ENTRY */
try {
    var __res__ = autoNews();
    $.writeln('=== PLAYGROUND RESULT ===');
    $.writeln(JSON.stringify(__res__));
} catch (e) {
    $.writeln('=== PLAYGROUND ERROR ===');
    $.writeln(e.toString() + (e.line ? ' (line ' + e.line + ')' : ''));
    alert('Playground error: ' + e.toString());
}
