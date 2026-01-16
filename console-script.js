// Auto Accept v40 - Multi-Method Click with Enhanced Detection
// Based on v39 + 7 Click Methods + Improved Button Matching
// Updated: 2026-01-17
(function () {
    'use strict';

    console.log('[AA40] 💉 Injection detected!');

    // Prevent duplicate execution
    if (window.__AA40__) { console.log('[AA40] Already running'); return; }
    window.__AA40__ = true;
    if (typeof window.__AA40_PENDING_CLICK__ === 'undefined') {
        window.__AA40_PENDING_CLICK__ = null;
    }

    // ================================
    // Configuration
    // ================================
    var enabled = true, panelOpen = false;
    var checkInterval = 800, cooldownMs = 1200, lastClickTime = 0;
    var savedPos = { top: 10, right: 10 }; // Default: top-right corner
    var VERSION = 'v40';

    // Clear old position and always start fresh at top-right
    try { localStorage.removeItem('aa-pos'); } catch (e) { }

    // Load saved stats only
    var stats = { total: 0, projects: {} };
    try {
        var st = localStorage.getItem('aa-stats'); if (st) stats = JSON.parse(st);
    } catch (e) { }

    // ================================
    // Enhanced Logging (visible in DevTools AND VS Code Output)
    // ================================
    function log(msg) {
        var timestamp = new Date().toLocaleTimeString();
        console.log('[AA40 ' + timestamp + ']', msg);
    }

    function logSuccess(msg) {
        console.log('%c[AA40] ✅ ' + msg, 'color: #10b981; font-weight: bold;');
    }

    function logWarning(msg) {
        console.log('%c[AA40] ⚠️ ' + msg, 'color: #f59e0b; font-weight: bold;');
    }

    function logError(msg) {
        console.log('%c[AA40] ❌ ' + msg, 'color: #ef4444; font-weight: bold;');
    }

    function saveStats() {
        try { localStorage.setItem('aa-stats', JSON.stringify(stats)); } catch (e) { }
    }

    function getProjectName() {
        var title = document.title || 'Unknown';
        var match = title.match(/^(.+?)\s*[-–—]\s*(.+?)\s*[-–—]\s*Antigravity/i);
        if (match) return match[2].trim();
        match = title.match(/^(.+?)\s*[-–—]\s*Antigravity/i);
        if (match) return match[1].trim();
        return title.split(' - ')[0] || 'Unknown';
    }

    function recordClick(type) {
        var project = getProjectName();
        stats.total++;
        if (!stats.projects[project]) stats.projects[project] = 0;
        stats.projects[project]++;
        saveStats();
        updateUI();
        logSuccess('Clicked: ' + type + ' | Project: ' + project + ' | Total: ' + stats.total);
    }

    // ================================
    // Visibility Check
    // ================================
    function isVisible(el) {
        try {
            if (!el) return false;
            var rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) return false;
            var style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
            return true;
        } catch (e) { return false; }
    }

    // ================================
    // Code Editor Detection (prevent false positives)
    // ================================
    function isInsideCodeEditor(el) {
        try {
            var parent = el;
            while (parent) {
                var classes = parent.className || '';
                var tagName = (parent.tagName || '').toLowerCase();
                if (classes.indexOf('monaco-editor') !== -1 ||
                    classes.indexOf('view-lines') !== -1 ||
                    classes.indexOf('lines-content') !== -1 ||
                    classes.indexOf('editor-container') !== -1 ||
                    classes.indexOf('inputarea') !== -1 ||
                    classes.indexOf('overflow-guard') !== -1 ||
                    classes.indexOf('monaco-mouse-cursor-text') !== -1 ||
                    tagName === 'code' ||
                    tagName === 'pre') {
                    return true;
                }
                parent = parent.parentElement;
            }
        } catch (e) { }
        return false;
    }

    // ================================
    // Action Helpers
    // ================================
    function normalizeText(text) {
        if (!text) return '';
        return text.replace(/\\s+/g, ' ').trim();
    }

    // IMPROVED: Extract action label even with nested shortcut spans
    function getActionLabel(text) {
        var normalized = normalizeText(text);
        if (!normalized) return null;
        var lower = normalized.toLowerCase();

        // Handle "Accept all" first (must check before "Accept")
        if (lower.indexOf('accept all') === 0 || lower.indexOf('acceptall') === 0) return 'Accept all';

        // Handle "Accept" with or without shortcut text like "Alt+⏎"
        // Match patterns: "Accept", "AcceptAlt", "Accept Alt+⏎" etc.
        if (/^accept(\s|alt|$)/i.test(normalized)) return 'Accept';

        if (lower.indexOf('retry') === 0) return 'Retry';
        if (lower.indexOf('allow this conversation') === 0 || lower.indexOf('allow') === 0) return 'Allow This Conversation';
        return null;
    }

    // NEW: Get clean text by extracting direct text nodes only (skip nested spans)
    function getDirectTextContent(el) {
        if (!el) return '';
        var text = '';
        for (var i = 0; i < el.childNodes.length; i++) {
            var node = el.childNodes[i];
            if (node.nodeType === 3) { // TEXT_NODE
                text += node.textContent;
            }
        }
        return text.trim();
    }

    function getDocWindow(el) {
        if (el && el.ownerDocument && el.ownerDocument.defaultView) {
            return el.ownerDocument.defaultView;
        }
        return window;
    }

    function isClickableAction(el) {
        if (!isVisible(el)) return false;
        if (!isInsideCodeEditor(el)) return true;
        return isTrustedActionElement(el);
    }

    function querySelectorAllDeep(root, selector) {
        var results = [];
        if (!root) return results;

        try {
            results = results.concat([].slice.call(root.querySelectorAll(selector)));
        } catch (e) { }

        var allNodes = [];
        try {
            allNodes = root.querySelectorAll ? root.querySelectorAll('*') : [];
        } catch (e2) { }

        for (var i = 0; i < allNodes.length; i++) {
            var node = allNodes[i];
            if (node && node.shadowRoot) {
                results = results.concat(querySelectorAllDeep(node.shadowRoot, selector));
            }
        }

        return results;
    }

    // ================================
    // Click Target Helpers
    // ================================
    function getClickTarget(el) {
        if (!el) return null;
        if (el.closest) {
            var target = el.closest('button, [role="button"], [data-action], [data-testid], a, [tabindex], .bg-ide-button-background, .cursor-pointer');
            if (target) return target;
        }
        return el;
    }

    function isTrustedActionElement(el) {
        if (!el) return false;
        var target = getClickTarget(el);
        if (!target) return false;

        var tagName = (target.tagName || '').toLowerCase();
        var role = target.getAttribute ? target.getAttribute('role') : '';
        var text = target.textContent ? target.textContent.trim() : '';
        var ariaLabel = target.getAttribute ? (target.getAttribute('aria-label') || '') : '';
        var dataAction = target.getAttribute ? (target.getAttribute('data-action') || '') : '';
        var dataTestId = target.getAttribute ? (target.getAttribute('data-testid') || '') : '';
        var titleText = target.getAttribute ? (target.getAttribute('title') || '') : '';
        var className = target.className || '';

        var isButtonish = tagName === 'button' || role === 'button';
        if (typeof className === 'string') {
            if (className.indexOf('bg-ide-button-background') !== -1) return true;
            if (className.indexOf('cursor-pointer') !== -1) isButtonish = true;
            if (className.indexOf('button') !== -1 ||
                className.indexOf('btn') !== -1 ||
                className.indexOf('action') !== -1) {
                isButtonish = true;
            }
        }

        var hasActionLabel = !!(getActionLabel(text) ||
            getActionLabel(ariaLabel) ||
            getActionLabel(dataAction) ||
            getActionLabel(dataTestId) ||
            getActionLabel(titleText));
        if (isButtonish && hasActionLabel) return true;

        return false;
    }

    function dispatchMouseLikeEvent(target, view, type, rect) {
        if (!target || !view) return;
        var isDown = type.indexOf('down') !== -1;
        var init = {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: view,
            button: 0,
            buttons: isDown ? 1 : 0,
            detail: 1,
            which: 1,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2
        };

        try {
            if (type.indexOf('pointer') === 0 && view.PointerEvent) {
                init.pointerType = 'mouse';
                init.isPrimary = true;
                init.pointerId = 1;
                init.pressure = isDown ? 0.5 : 0;
                target.dispatchEvent(new view.PointerEvent(type, init));
                return;
            }
            target.dispatchEvent(new view.MouseEvent(type, init));
        } catch (e) { }
    }

    function dispatchKeyboardEvent(target, view, type, key, options) {
        if (!target || !view) return;
        var init = {
            bubbles: true,
            cancelable: true,
            composed: true,
            key: key,
            code: options.code || key,
            keyCode: options.keyCode || 0,
            which: options.keyCode || 0,
            altKey: !!options.altKey,
            ctrlKey: !!options.ctrlKey,
            shiftKey: !!options.shiftKey,
            metaKey: !!options.metaKey
        };
        try {
            target.dispatchEvent(new view.KeyboardEvent(type, init));
        } catch (e) { }
    }

    function dispatchClickSequence(target, view, rect) {
        if (!target || !view || !rect) return false;
        var types = [
            'pointerover',
            'pointerenter',
            'mouseover',
            'mouseenter',
            'pointerdown',
            'mousedown',
            'pointerup',
            'mouseup',
            'click'
        ];
        for (var i = 0; i < types.length; i++) {
            dispatchMouseLikeEvent(target, view, types[i], rect);
        }
        return true;
    }

    function tryElementFromPoint(target, rect) {
        if (!target || !rect || !target.ownerDocument) return null;
        var doc = target.ownerDocument;
        var x = rect.left + rect.width / 2;
        var y = rect.top + rect.height / 2;
        try {
            var elAtPoint = doc.elementFromPoint(x, y);
            if (elAtPoint) return elAtPoint;
        } catch (e) { }
        return null;
    }

    function getClickPoint(target) {
        if (!target) return null;
        var rect = null;
        try { rect = target.getBoundingClientRect(); } catch (e) { return null; }
        if (!rect) return null;
        var view = getDocWindow(target);
        var x = rect.left + rect.width / 2;
        var y = rect.top + rect.height / 2;
        var maxX = (view && view.innerWidth ? view.innerWidth : rect.right) - 1;
        var maxY = (view && view.innerHeight ? view.innerHeight : rect.bottom) - 1;
        x = Math.max(0, Math.min(x, maxX));
        y = Math.max(0, Math.min(y, maxY));
        return {
            x: x,
            y: y,
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height
        };
    }

    function setPendingClick(target, label) {
        var point = getClickPoint(target);
        if (!point) return false;
        window.__AA40_PENDING_CLICK__ = {
            x: point.x,
            y: point.y,
            left: point.left,
            top: point.top,
            width: point.width,
            height: point.height,
            type: label || null,
            ts: Date.now()
        };
        return true;
    }

    function clearPendingClick() {
        window.__AA40_PENDING_CLICK__ = null;
    }

    // ================================
    // Click Element - v40 with 7 Click Methods!
    // ================================
    function clickElement(el) {
        var target = getClickTarget(el);
        if (!target) {
            logWarning('No click target found');
            return false;
        }
        if (isInsideCodeEditor(target) && !isTrustedActionElement(target)) {
            logWarning('Skipped: element is inside code editor');
            return false;
        }
        var view = getDocWindow(target);
        var rect = null;
        var successCount = 0;
        var actionLabel = getActionLabel(target.textContent || '') || getActionLabel(getDirectTextContent(target));

        log('🔧 Attempting 7 click methods on: ' + (target.textContent || '').substring(0, 30));

        try {
            // Prepare element
            try { target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch (e) { }
            try { rect = target.getBoundingClientRect(); } catch (e) { }

            if (!rect || rect.width <= 0 || rect.height <= 0) {
                rect = { left: 0, top: 0, width: 50, height: 30 };
            }

            // =========================================
            // METHOD 1: Native .click()
            // =========================================
            try {
                target.click();
                successCount++;
                log('  ✓ Method 1: Native click');
            } catch (e) { log('  ✗ Method 1 failed: ' + e.message); }

            // =========================================
            // METHOD 2: Full Mouse Event Sequence
            // =========================================
            try {
                var mouseEvents = ['mouseenter', 'mouseover', 'mousedown', 'mouseup', 'click'];
                for (var i = 0; i < mouseEvents.length; i++) {
                    var evt = new MouseEvent(mouseEvents[i], {
                        bubbles: true,
                        cancelable: true,
                        view: view,
                        button: 0,
                        buttons: mouseEvents[i] === 'mousedown' ? 1 : 0,
                        clientX: rect.left + rect.width / 2,
                        clientY: rect.top + rect.height / 2
                    });
                    target.dispatchEvent(evt);
                }
                successCount++;
                log('  ✓ Method 2: Mouse events');
            } catch (e) { log('  ✗ Method 2 failed: ' + e.message); }

            // =========================================
            // METHOD 3: Pointer Events (for React/Vue)
            // =========================================
            try {
                if (view.PointerEvent) {
                    var pointerEvents = ['pointerenter', 'pointerover', 'pointerdown', 'pointerup'];
                    for (var j = 0; j < pointerEvents.length; j++) {
                        var pEvt = new PointerEvent(pointerEvents[j], {
                            bubbles: true,
                            cancelable: true,
                            view: view,
                            pointerType: 'mouse',
                            isPrimary: true,
                            pointerId: 1,
                            button: 0,
                            buttons: pointerEvents[j] === 'pointerdown' ? 1 : 0,
                            clientX: rect.left + rect.width / 2,
                            clientY: rect.top + rect.height / 2
                        });
                        target.dispatchEvent(pEvt);
                    }
                    successCount++;
                    log('  ✓ Method 3: Pointer events');
                }
            } catch (e) { log('  ✗ Method 3 failed: ' + e.message); }

            // =========================================
            // METHOD 4: Focus + Enter Key (for buttons)
            // =========================================
            try {
                target.focus();
                var enterDown = new KeyboardEvent('keydown', {
                    bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13
                });
                var enterUp = new KeyboardEvent('keyup', {
                    bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13
                });
                target.dispatchEvent(enterDown);
                target.dispatchEvent(enterUp);
                successCount++;
                log('  ✓ Method 4: Enter key');
            } catch (e) { log('  ✗ Method 4 failed: ' + e.message); }

            // =========================================
            // METHOD 5: Space Key (for span buttons)
            // =========================================
            try {
                target.focus();
                var spaceDown = new KeyboardEvent('keydown', {
                    bubbles: true, cancelable: true, key: ' ', code: 'Space', keyCode: 32
                });
                var spaceUp = new KeyboardEvent('keyup', {
                    bubbles: true, cancelable: true, key: ' ', code: 'Space', keyCode: 32
                });
                target.dispatchEvent(spaceDown);
                target.dispatchEvent(spaceUp);
                successCount++;
                log('  ✓ Method 5: Space key');
            } catch (e) { log('  ✗ Method 5 failed: ' + e.message); }

            // =========================================
            // METHOD 6: Alt+Enter (Accept shortcut)
            // =========================================
            try {
                if (actionLabel === 'Accept') {
                    var altEnterTargets = [target, view.document.body, view.document, view];
                    for (var k = 0; k < altEnterTargets.length; k++) {
                        var t = altEnterTargets[k];
                        if (!t || !t.dispatchEvent) continue;
                        t.dispatchEvent(new KeyboardEvent('keydown', {
                            bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13, altKey: true
                        }));
                        t.dispatchEvent(new KeyboardEvent('keyup', {
                            bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13, altKey: true
                        }));
                    }
                    successCount++;
                    log('  ✓ Method 6: Alt+Enter shortcut');
                }
            } catch (e) { log('  ✗ Method 6 failed: ' + e.message); }

            // =========================================
            // METHOD 7: Direct onclick handler invocation
            // =========================================
            try {
                if (typeof target.onclick === 'function') {
                    target.onclick.call(target, { type: 'click', target: target, currentTarget: target, preventDefault: function () { }, stopPropagation: function () { } });
                    successCount++;
                    log('  ✓ Method 7: Direct onclick');
                }
            } catch (e) { log('  ✗ Method 7 failed: ' + e.message); }

            // =========================================
            // BONUS: Try parent button if target is span
            // =========================================
            if (target.tagName && target.tagName.toLowerCase() === 'span') {
                var parentBtn = target.closest('button') || target.parentElement;
                if (parentBtn && parentBtn !== target) {
                    try {
                        parentBtn.click();
                        log('  ✓ Bonus: Parent element click');
                        successCount++;
                    } catch (e) { }
                }
            }
            log('?? Click methods completed: ' + successCount + '/7+ succeeded');
            if (successCount > 0) {
                clearPendingClick();
                return true;
            }
            if (window.__AA40_USE_CDP__ && setPendingClick(target, actionLabel)) {
                log('dY"% Queued native CDP click');
                return true;
            }
            return false;
        } catch (e) {
            logError('Click failed: ' + e);
            return false;
        }
    }

    // ================================
    // Accept Button Detection - v40 with EXACT selectors!
    // ================================
    function findAcceptButtonInDoc(doc) {
        try {
            // ==================== PRIORITY 1: EXACT MATCH for user's HTML ====================
            // Target: <button class="hover:bg-ide-button-hover-background cursor-pointer ...">Accept<span>...</span></button>
            // Target: <span class="hover:text-ide-button-hover-color ...">Accept all</span>

            // 1A. Buttons with bg-ide-button-background (Accept button)
            var exactButtons = doc.querySelectorAll('button.bg-ide-button-background, button[class*="bg-ide-button-background"]');
            for (var i = 0; i < exactButtons.length; i++) {
                var btn = exactButtons[i];
                // Use direct text content to avoid nested shortcut text
                var directText = getDirectTextContent(btn);
                var fullText = btn.textContent || '';
                var label = getActionLabel(directText) || getActionLabel(fullText);
                if (label && isVisible(btn) && !isInsideCodeEditor(btn)) {
                    log('🎯 Found via exact button selector: "' + directText + '" → ' + label);
                    return { el: btn, type: label };
                }
            }

            // 1B. Spans with bg-ide-button-background (Accept all button)  
            var exactSpans = doc.querySelectorAll('span.bg-ide-button-background, span[class*="bg-ide-button-background"]');
            for (var j = 0; j < exactSpans.length; j++) {
                var span = exactSpans[j];
                var spanText = span.textContent ? span.textContent.trim() : '';
                var spanLabel = getActionLabel(spanText);
                if (spanLabel && isVisible(span) && !isInsideCodeEditor(span)) {
                    log('🎯 Found via exact span selector: "' + spanText + '" → ' + spanLabel);
                    return { el: span, type: spanLabel };
                }
            }

            // ==================== PRIORITY 2: Class-based matching ====================
            // Match cursor-pointer elements with Accept text
            var cursorElements = doc.querySelectorAll('.cursor-pointer, [class*="cursor-pointer"]');
            for (var k = 0; k < cursorElements.length; k++) {
                var el = cursorElements[k];
                var elText = getDirectTextContent(el) || el.textContent || '';
                var elLabel = getActionLabel(elText);
                if (elLabel && isVisible(el) && !isInsideCodeEditor(el)) {
                    log('🎯 Found via cursor-pointer: "' + elText.substring(0, 20) + '" → ' + elLabel);
                    return { el: el, type: elLabel };
                }
            }

            // ==================== PRIORITY 3: text-ide-button-color matching ====================
            var ideButtonElements = doc.querySelectorAll('[class*="text-ide-button-color"], [class*="ide-button"]');
            for (var m = 0; m < ideButtonElements.length; m++) {
                var ideEl = ideButtonElements[m];
                var ideText = ideEl.textContent ? ideEl.textContent.trim() : '';
                var ideLabel = getActionLabel(ideText);
                if (ideLabel && isVisible(ideEl) && !isInsideCodeEditor(ideEl)) {
                    log('🎯 Found via ide-button class: "' + ideText.substring(0, 20) + '" → ' + ideLabel);
                    return { el: ideEl, type: ideLabel };
                }
            }

            // ==================== PRIORITY 4: Generic button/span scan ====================
            var allButtons = doc.querySelectorAll('button, span, div[role="button"], a[role="button"]');
            for (var n = 0; n < allButtons.length; n++) {
                var genEl = allButtons[n];
                var genText = getDirectTextContent(genEl) || genEl.textContent || '';
                var genLabel = getActionLabel(genText);
                if (genLabel && isClickableAction(genEl)) {
                    log('🎯 Found via generic scan: "' + genText.substring(0, 20) + '" → ' + genLabel);
                    return { el: genEl, type: genLabel };
                }
            }

            // ==================== PRIORITY 5: Shadow DOM deep scan ====================
            var deepButtons = querySelectorAllDeep(doc, 'button, span, [role="button"]');
            for (var p = 0; p < deepButtons.length; p++) {
                var deepEl = deepButtons[p];
                var deepText = deepEl.textContent || '';
                var deepLabel = getActionLabel(deepText);
                if (deepLabel && isClickableAction(deepEl)) {
                    log('🎯 Found via deep scan: "' + deepText.substring(0, 20) + '" → ' + deepLabel);
                    return { el: deepEl, type: deepLabel };
                }
            }
        } catch (e) { logError('Error in findAcceptButtonInDoc: ' + e); }
        return null;
    }

    function findAcceptButtonInDocLegacy(doc) {
        try {
            // ==================== METHOD 1: Direct selectors ====================
            // Try common button selectors first
            var selectors = [
                // Primary: bg-ide-button-background style
                'span.bg-ide-button-background',
                'button.bg-ide-button-background',
                // Secondary: aria-label patterns
                'button[aria-label*="Accept"]',
                'button[aria-label*="accept"]',
                '[role="button"][aria-label*="Accept"]',
                // Tertiary: data attributes
                'button[data-action*="accept"]',
                '[data-testid*="accept"]',
                // Quaternary: class patterns
                'button.accept-button',
                '.accept-btn',
                '.accept-action'
            ];

            for (var s = 0; s < selectors.length; s++) {
                var elements = doc.querySelectorAll(selectors[s]);
                for (var e = 0; e < elements.length; e++) {
                    var el = elements[e];
                    var txt = el.textContent ? el.textContent.trim() : '';
                    if (/Accept|Allow|Retry/i.test(txt) && isVisible(el) && !isInsideCodeEditor(el)) {
                        log('✅ Found via selector "' + selectors[s] + '": ' + txt.substring(0, 30));
                        return { el: el, type: txt.split(/\s+/).slice(0, 2).join(' ') };
                    }
                }
            }

            // ==================== METHOD 2: Text content scan ====================
            // Scan all interactive elements for Accept/Allow text
            var interactiveElements = doc.querySelectorAll('button, span, div[role="button"], a[role="button"], [tabindex="0"]');
            for (var i = 0; i < interactiveElements.length; i++) {
                var el = interactiveElements[i];
                var txt = el.textContent ? el.textContent.trim() : '';

                // Match exactly "Accept", "Accept all", or starts with "Allow"
                if (txt === 'Accept' || txt === 'Accept all' || txt === 'Retry' ||
                    (txt.indexOf('Accept') === 0 && txt.length < 30) ||
                    (txt.indexOf('Allow') === 0 && txt.length < 30)) {

                    if (isVisible(el) && !isInsideCodeEditor(el)) {
                        // Make sure it's not just text inside code
                        var parentTag = el.parentElement ? el.parentElement.tagName : '';
                        if (parentTag !== 'CODE' && parentTag !== 'PRE') {
                            log('✅ Found via text scan: "' + txt.substring(0, 30) + '"');
                            return { el: el, type: txt.split(/\s+/).slice(0, 2).join(' ') };
                        }
                    }
                }
            }

            // ==================== METHOD 3: Class-based deep scan ====================
            // Look for elements with button-like classes containing Accept text
            var allElements = doc.querySelectorAll('*');
            for (var j = 0; j < allElements.length; j++) {
                var el = allElements[j];
                var classes = el.className || '';
                if (typeof classes !== 'string') continue;

                // Check if element has button-like class
                if (classes.indexOf('button') !== -1 ||
                    classes.indexOf('btn') !== -1 ||
                    classes.indexOf('action') !== -1) {
                    var txt = el.textContent ? el.textContent.trim() : '';
                    if (/^Accept(\s|$)/i.test(txt) && isVisible(el) && !isInsideCodeEditor(el)) {
                        log('✅ Found via class scan: "' + txt.substring(0, 30) + '" class=' + classes.substring(0, 50));
                        return { el: el, type: 'Accept' };
                    }
                }
            }

        } catch (e) { logError('Error in findAcceptButtonInDoc: ' + e); }
        return null;
    }

    function findAcceptButton() {
        var found = findAcceptButtonInDoc(document);
        if (found) return found;
        found = findAcceptButtonInDocLegacy(document);
        if (found) return found;
        try {
            var iframes = document.querySelectorAll('iframe, webview');
            for (var i = 0; i < iframes.length; i++) {
                try {
                    var iframeDoc = iframes[i].contentDocument || (iframes[i].contentWindow && iframes[i].contentWindow.document);
                    if (iframeDoc) {
                        found = findAcceptButtonInDoc(iframeDoc);
                        if (found) return found;
                        found = findAcceptButtonInDocLegacy(iframeDoc);
                        if (found) return found;
                    }
                } catch (e) { }
            }
        } catch (e) { }
        return null;
    }

    // ================================
    // Main Check Loop
    // ================================
    var checkCount = 0;
    function check() {
        if (!enabled) return;
        checkCount++;

        // Log every 10 checks to show it's running
        if (checkCount % 10 === 0) {
            log('🔄 Scan #' + checkCount + ' | Total clicks: ' + stats.total);
        }

        var now = Date.now();
        if (now - lastClickTime < cooldownMs) return;

        var found = findAcceptButton();
        if (found && found.el) {
            log('🎯 Found: ' + found.type);
            if (clickElement(found.el)) {
                lastClickTime = now;
                recordClick(found.type);
            }
        }
    }

    // ================================
    // UI Styles
    // ================================
    var uiWindow = window;
    var uiDocument = document;
    try {
        if (window.top && window.top !== window && window.top.document && window.top.document.body) {
            uiWindow = window.top;
            uiDocument = window.top.document;
        } else if (window.parent && window.parent !== window && window.parent.document && window.parent.document.body) {
            uiWindow = window.parent;
            uiDocument = window.parent.document;
        }
    } catch (e) { }

    var style = uiDocument.createElement('style');
    style.id = 'aa-style';
    style.textContent = `
        #aa-btn {
            position: fixed; width: 38px; height: 38px; border-radius: 12px;
            background: linear-gradient(135deg, #10b981, #059669);
            border: none; cursor: grab; z-index: 999999;
            pointer-events: auto; touch-action: none;
            display: flex; align-items: center; justify-content: center;
            font-size: 20px; box-shadow: 0 4px 15px rgba(16,185,129,0.4);
            transition: box-shadow 0.3s, transform 0.2s;
            animation: aa-pulse 2s infinite; user-select: none;
        }
        #aa-btn:hover { box-shadow: 0 6px 25px rgba(16,185,129,0.6); }
        #aa-btn.dragging { cursor: grabbing; transform: scale(1.1); animation: none; }
        #aa-btn.disabled { background: linear-gradient(135deg, #6b7280, #4b5563); animation: none; }
        @keyframes aa-pulse { 0%,100% { box-shadow: 0 4px 15px rgba(16,185,129,0.4); } 50% { box-shadow: 0 4px 30px rgba(16,185,129,0.7); } }
        
        #aa-panel {
            position: fixed; width: 300px; max-height: 400px; overflow-y: auto;
            background: rgba(15,15,20,0.95); backdrop-filter: blur(20px);
            border: 1px solid rgba(255,255,255,0.1); border-radius: 16px;
            z-index: 999998; font-family: -apple-system, sans-serif;
            color: #fff; display: none; 
            box-shadow: 0 20px 50px rgba(0,0,0,0.5);
        }
        #aa-panel.open { display: block; }
        
        .aa-header { padding: 14px 18px; background: linear-gradient(135deg, #10b981, #059669); display: flex; justify-content: space-between; align-items: center; border-radius: 16px 16px 0 0; }
        .aa-header h3 { margin: 0; font-size: 15px; font-weight: 600; }
        .aa-close { background: none; border: none; color: #fff; font-size: 18px; cursor: pointer; }
        
        .aa-content { padding: 16px; }
        .aa-stat-row { display: flex; gap: 10px; margin-bottom: 14px; }
        .aa-stat { flex: 1; text-align: center; padding: 10px; background: rgba(255,255,255,0.05); border-radius: 8px; }
        .aa-stat-value { font-size: 22px; font-weight: 700; color: #10b981; }
        .aa-stat-label { font-size: 10px; color: rgba(255,255,255,0.5); margin-top: 2px; }
        
        .aa-toggle-row { display: flex; justify-content: space-between; align-items: center; padding: 10px 0; border-top: 1px solid rgba(255,255,255,0.1); }
        .aa-toggle { width: 44px; height: 24px; background: #4b5563; border-radius: 12px; cursor: pointer; position: relative; transition: background 0.3s; }
        .aa-toggle.active { background: #10b981; }
        .aa-toggle::after { content: ''; position: absolute; top: 2px; left: 2px; width: 20px; height: 20px; background: #fff; border-radius: 50%; transition: transform 0.3s; }
        .aa-toggle.active::after { transform: translateX(20px); }
        
        .aa-section-title { font-size: 12px; color: rgba(255,255,255,0.6); margin: 14px 0 8px; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 12px; }
        .aa-project-list { max-height: 150px; overflow-y: auto; }
        .aa-project { display: flex; justify-content: space-between; padding: 6px 0; font-size: 12px; border-bottom: 1px solid rgba(255,255,255,0.05); }
        .aa-project-name { color: rgba(255,255,255,0.8); max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .aa-project-count { color: #10b981; font-weight: 600; }
        
        .aa-info { font-size: 10px; color: rgba(255,255,255,0.4); margin-top: 12px; text-align: center; }
        .aa-reset { background: rgba(239, 68, 68, 0.2); color: #ef4444; border: none; padding: 6px 12px; border-radius: 6px; font-size: 11px; cursor: pointer; margin-top: 10px; }
        .aa-reset:hover { background: rgba(239, 68, 68, 0.3); }
    `;
    if (uiDocument.head) uiDocument.head.appendChild(style);
    else if (uiDocument.body) uiDocument.body.appendChild(style);

    // Button
    var btn = uiDocument.createElement('button');
    btn.id = 'aa-btn';
    btn.textContent = '🤖';
    btn.style.top = savedPos.top + 'px';
    btn.style.right = savedPos.right + 'px';
    if (uiDocument.body) uiDocument.body.appendChild(btn);

    // Panel
    var panel = uiDocument.createElement('div');
    panel.id = 'aa-panel';

    var header = uiDocument.createElement('div');
    header.className = 'aa-header';
    var h3 = uiDocument.createElement('h3');
    h3.textContent = '🤖 Auto Accept ' + VERSION;
    var closeBtn = uiDocument.createElement('button');
    closeBtn.className = 'aa-close';
    closeBtn.textContent = '×';
    header.appendChild(h3);
    header.appendChild(closeBtn);

    var content = uiDocument.createElement('div');
    content.className = 'aa-content';

    // Stats row
    var statRow = uiDocument.createElement('div');
    statRow.className = 'aa-stat-row';

    var stat1 = uiDocument.createElement('div');
    stat1.className = 'aa-stat';
    var clicksVal = uiDocument.createElement('div');
    clicksVal.className = 'aa-stat-value';
    clicksVal.id = 'aa-clicks';
    clicksVal.textContent = stats.total;
    var clicksLabel = uiDocument.createElement('div');
    clicksLabel.className = 'aa-stat-label';
    clicksLabel.textContent = 'Total Clicks';
    stat1.appendChild(clicksVal);
    stat1.appendChild(clicksLabel);

    var stat2 = uiDocument.createElement('div');
    stat2.className = 'aa-stat';
    var timeVal = uiDocument.createElement('div');
    timeVal.className = 'aa-stat-value';
    timeVal.id = 'aa-time';
    timeVal.textContent = Math.floor(stats.total * 5 / 60) + 'm';
    var timeLabel = uiDocument.createElement('div');
    timeLabel.className = 'aa-stat-label';
    timeLabel.textContent = 'Time Saved';
    stat2.appendChild(timeVal);
    stat2.appendChild(timeLabel);

    statRow.appendChild(stat1);
    statRow.appendChild(stat2);

    // Toggle row
    var toggleRow = uiDocument.createElement('div');
    toggleRow.className = 'aa-toggle-row';
    var toggleLabel = uiDocument.createElement('span');
    toggleLabel.style.fontSize = '13px';
    toggleLabel.textContent = 'Auto Accept';
    var toggleSwitch = uiDocument.createElement('div');
    toggleSwitch.className = 'aa-toggle active';
    toggleSwitch.id = 'aa-toggle';
    toggleRow.appendChild(toggleLabel);
    toggleRow.appendChild(toggleSwitch);

    // Project section
    var projectTitle = uiDocument.createElement('div');
    projectTitle.className = 'aa-section-title';
    projectTitle.textContent = '📁 Projects';

    var projectList = uiDocument.createElement('div');
    projectList.className = 'aa-project-list';
    projectList.id = 'aa-project-list';

    // Reset button
    var resetBtn = uiDocument.createElement('button');
    resetBtn.className = 'aa-reset';
    resetBtn.textContent = '🗑️ Reset Stats';
    resetBtn.onclick = function () {
        if (confirm('Reset all stats?')) {
            stats = { total: 0, projects: {} };
            saveStats();
            updateUI();
            log('🗑️ Stats reset');
        }
    };

    // Info
    var info = uiDocument.createElement('div');
    info.className = 'aa-info';
    info.textContent = 'Drag 🤖 to move • Click to toggle panel';

    content.appendChild(statRow);
    content.appendChild(toggleRow);
    content.appendChild(projectTitle);
    content.appendChild(projectList);
    content.appendChild(resetBtn);
    content.appendChild(info);

    panel.appendChild(header);
    panel.appendChild(content);
    if (uiDocument.body) uiDocument.body.appendChild(panel);

    closeBtn.onclick = function () { panel.classList.remove('open'); panelOpen = false; };
    toggleSwitch.onclick = function () { enabled = !enabled; updateUI(); log(enabled ? '✅ Enabled' : '⏸️ Disabled'); };

    function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }

    function getViewportSize() {
        if (uiWindow.visualViewport) {
            return {
                width: Math.round(uiWindow.visualViewport.width),
                height: Math.round(uiWindow.visualViewport.height)
            };
        }
        var docEl = uiDocument.documentElement || {};
        return {
            width: docEl.clientWidth || uiWindow.innerWidth || 800,
            height: docEl.clientHeight || uiWindow.innerHeight || 600
        };
    }

    function updateDragPosition(clientX, clientY) {
        var dx = dragStartX - clientX;
        var dy = clientY - dragStartY;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) wasDragged = true;

        var viewport = getViewportSize();
        var btnWidth = btn.offsetWidth || 38;
        var btnHeight = btn.offsetHeight || 38;

        var maxRight = Math.max(0, viewport.width - btnWidth);
        var maxTop = Math.max(0, viewport.height - btnHeight);

        var newRight = clamp(btnStartRight + dx, 0, maxRight);
        var newTop = clamp(btnStartTop + dy, 0, maxTop);

        btn.style.right = newRight + 'px';
        btn.style.top = newTop + 'px';
    }

    // Drag
    var isDragging = false, wasDragged = false, dragStartX, dragStartY, btnStartRight, btnStartTop;
    var dragType = null;
    var dragPointerId = null;

    function startDrag(clientX, clientY, type, pointerId) {
        if (isDragging) return;
        dragType = type;
        dragPointerId = pointerId || null;
        isDragging = true;
        wasDragged = false;
        btn.classList.add('dragging');
        dragStartX = clientX;
        dragStartY = clientY;
        btnStartRight = parseInt(btn.style.right, 10) || savedPos.right;
        btnStartTop = parseInt(btn.style.top, 10) || savedPos.top;
    }

    function finishDrag() {
        if (!isDragging) return;
        isDragging = false;
        btn.classList.remove('dragging');
        savedPos = { top: parseInt(btn.style.top) || savedPos.top, right: parseInt(btn.style.right) || savedPos.right };
        try { localStorage.setItem('aa-pos', JSON.stringify(savedPos)); } catch (e) { }
        if (!wasDragged) {
            panelOpen = !panelOpen;
            panel.classList.toggle('open', panelOpen);
            panel.style.top = (parseInt(btn.style.top) + 45) + 'px';
            panel.style.right = Math.max(10, parseInt(btn.style.right) - 100) + 'px';
            if (panelOpen) updateUI();
        }
        dragType = null;
        dragPointerId = null;
    }

    btn.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        startDrag(e.clientX, e.clientY, 'pointer', e.pointerId);
        try { btn.setPointerCapture(e.pointerId); } catch (e1) { }
        e.preventDefault(); e.stopPropagation();
    });

    uiDocument.addEventListener('pointermove', function (e) {
        if (!isDragging || dragType !== 'pointer') return;
        if (dragPointerId !== null && e.pointerId !== dragPointerId) return;
        updateDragPosition(e.clientX, e.clientY);
    });

    uiDocument.addEventListener('pointerup', function (e) {
        if (!isDragging || dragType !== 'pointer') return;
        if (dragPointerId !== null && e.pointerId !== dragPointerId) return;
        try { btn.releasePointerCapture(e.pointerId); } catch (e1) { }
        finishDrag();
    });

    uiDocument.addEventListener('pointercancel', function (e) {
        if (!isDragging || dragType !== 'pointer') return;
        if (dragPointerId !== null && e.pointerId !== dragPointerId) return;
        try { btn.releasePointerCapture(e.pointerId); } catch (e1) { }
        finishDrag();
    });

    btn.addEventListener('mousedown', function (e) {
        if (e.button !== 0 || dragType === 'pointer') return;
        startDrag(e.clientX, e.clientY, 'mouse');
        e.preventDefault(); e.stopPropagation();
    });

    uiDocument.addEventListener('mousemove', function (e) {
        if (!isDragging || dragType !== 'mouse') return;
        updateDragPosition(e.clientX, e.clientY);
    });

    uiDocument.addEventListener('mouseup', function () {
        if (!isDragging || dragType !== 'mouse') return;
        finishDrag();
    });

    // Touch support
    btn.addEventListener('touchstart', function (e) {
        if (dragType === 'pointer') return;
        if (e.touches.length !== 1) return;
        var touch = e.touches[0];
        startDrag(touch.clientX, touch.clientY, 'touch');
        e.preventDefault(); e.stopPropagation();
    }, { passive: false });

    uiDocument.addEventListener('touchmove', function (e) {
        if (!isDragging || dragType !== 'touch') return;
        var touch = e.touches[0];
        updateDragPosition(touch.clientX, touch.clientY);
        e.preventDefault();
    }, { passive: false });

    uiDocument.addEventListener('touchend', function () {
        if (!isDragging || dragType !== 'touch') return;
        finishDrag();
    });

    function updateUI() {
        btn.classList.toggle('disabled', !enabled);
        btn.textContent = enabled ? '🤖' : '⏸️';
        toggleSwitch.classList.toggle('active', enabled);
        clicksVal.textContent = stats.total;
        timeVal.textContent = Math.floor(stats.total * 5 / 60) + 'm';

        // Update project list
        while (projectList.firstChild) projectList.removeChild(projectList.firstChild);
        var projects = Object.keys(stats.projects).sort(function (a, b) { return stats.projects[b] - stats.projects[a]; });
        if (projects.length === 0) {
            var empty = uiDocument.createElement('div');
            empty.style.cssText = 'font-size:11px; color:rgba(255,255,255,0.4); padding:10px 0;';
            empty.textContent = 'No projects yet';
            projectList.appendChild(empty);
        } else {
            projects.forEach(function (name) {
                var row = uiDocument.createElement('div');
                row.className = 'aa-project';
                var nameEl = uiDocument.createElement('span');
                nameEl.className = 'aa-project-name';
                nameEl.textContent = name;
                nameEl.title = name;
                var countEl = uiDocument.createElement('span');
                countEl.className = 'aa-project-count';
                countEl.textContent = stats.projects[name] + ' clicks';
                row.appendChild(nameEl);
                row.appendChild(countEl);
                projectList.appendChild(row);
            });
        }
    }

    // ================================
    // MutationObserver for Instant Detection
    // ================================
    var observer = null;
    var observerDebounce = null;

    function setupMutationObserver() {
        if (observer) return; // Already set up

        observer = new MutationObserver(function (mutations) {
            if (!enabled) return;

            // Debounce to avoid multiple checks
            if (observerDebounce) clearTimeout(observerDebounce);
            observerDebounce = setTimeout(function () {
                var now = Date.now();
                if (now - lastClickTime < cooldownMs) return;

                var found = findAcceptButton();
                if (found && found.el) {
                    log('🔔 MutationObserver detected button: ' + found.type);
                    if (clickElement(found.el)) {
                        lastClickTime = now;
                        recordClick(found.type);
                    }
                }
            }, 100); // Small delay to let DOM settle
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class', 'style']
        });

        log('👁️ MutationObserver active - will detect buttons instantly!');
    }

    // Start observer after a brief delay
    setTimeout(setupMutationObserver, 500);

    // ================================
    // Start Interval (backup for missed events)
    // ================================
    var intervalId = setInterval(check, checkInterval);

    // ================================
    // Stop Function (for extension control)
    // ================================
    window.__AA40_STOP__ = function () {
        clearInterval(intervalId);
        if (observer) observer.disconnect();
        if (observerDebounce) clearTimeout(observerDebounce);
        btn.remove(); panel.remove(); style.remove();
        window.__AA40__ = false;
        log('⏹️ Stopped');
    };

    // Expose for extension
    window.__AUTO_ACCEPT_V40__ = {
        stop: function () { window.__AA40_STOP__(); },
        version: VERSION,
        stats: stats,
        forceCheck: function () { check(); return findAcceptButton(); },
        getPendingClick: function () { return window.__AA40_PENDING_CLICK__ || null; },
        clearPendingClick: function () { window.__AA40_PENDING_CLICK__ = null; },
        setUseCdpClick: function (value) { window.__AA40_USE_CDP__ = !!value; }
    };

    updateUI();

    // ================================
    // Startup Logs (IMPORTANT for visibility!)
    // ================================
    console.log('');
    console.log('%c╔══════════════════════════════════════════════════════════╗', 'color: #10b981; font-weight: bold;');
    console.log('%c║   🤖 Auto Accept ' + VERSION + ' Started!                            ║', 'color: #10b981; font-weight: bold;');
    console.log('%c╠══════════════════════════════════════════════════════════╣', 'color: #10b981; font-weight: bold;');
    console.log('%c║   📊 Total clicks: ' + stats.total.toString().padEnd(38) + '║', 'color: #10b981;');
    console.log('%c║   📁 Projects: ' + Object.keys(stats.projects).length.toString().padEnd(42) + '║', 'color: #10b981;');
    console.log('%c║   ⏱️ Check interval: ' + (checkInterval / 1000) + 's + MutationObserver           ║', 'color: #10b981;');
    console.log('%c╚══════════════════════════════════════════════════════════╝', 'color: #10b981; font-weight: bold;');
    console.log('');

    log('🚀 Script is now running! Look for the 🤖 button in the UI.');
    log('👁️ MutationObserver will detect Accept buttons INSTANTLY when they appear!');
    log('📍 Every 10 scans, a backup status message will appear here.');
})();
