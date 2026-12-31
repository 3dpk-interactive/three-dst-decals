
class ColourPicker {

    constructor(container, options = {}) {

        this.container = document.createElement("div")
        this.container.id = container
        this.container.className = "colourPickerContainer"

        this.options = {
            initialColour: options.initialColour || "#5685d8",
            onChange: options.onChange || (() => {}),
        };

        this.hsl = this.hexToHSL(
            this.colourToHex(this.options.initialColour)
        );

        this.createElements();
        this.updateColour();

        this.isChanging = false
    }

    createElements() {

        const el = (tag, className, parent, text) => {

            const element = document.createElement(tag);

            if (className) element.className = className;
            if (text !== undefined) element.textContent = text;
            if (parent) parent.appendChild(element);

            return element;
        };

        this.root = el("div", "colour-picker", this.container);

        this.trigger = el("button", "colour-picker-trigger", this.root);
        this.trigger.type = "button";
        this.trigger.setAttribute("aria-label", "Choose colour");
        this.trigger.setAttribute("aria-expanded", "false");

        this.swatch = el("div", "colour-picker-swatch", this.trigger);

        this.popup = el("div", "colour-picker-popup", this.root);

        this.wheel = el("div", "colour-picker-wheel", this.popup);
        this.marker = el("div", "colour-picker-marker", this.wheel);

        this.controls = el("div", "colour-picker-controls", this.popup);

        this.sliders = {};

        ["h", "s", "l"].forEach(key => {

            const names = {
                h: "Hue",
                s: "Saturation",
                l: "Lightness"
            };

            const max = key === "h" ? 360 : 100;

            const group = el("div", "colour-picker-control", this.controls);

            const label = el("div", "colour-picker-label", group);

            el("span", "", label, names[key]);

            const value = el("span", "colour-picker-value", label);

            const slider = el("input", "colour-picker-slider", group);

            slider.type = "range";
            slider.min = 0;
            slider.max = max;
            slider.step = 1;

            this.sliders[key] = { slider, value };

            slider.addEventListener("input", () => {

                this.hsl[key] = Number(slider.value);

                this.updateColour();

            });

        });

        const footer = el("div", "colour-picker-footer", this.popup);

        this.hex = el("input", "colour-picker-hex", footer);

        this.hex.type = "text";
        this.hex.value = "#5685D8";
        this.hex.maxLength = 7;
        this.hex.spellcheck = false;
        this.hex.autocomplete = "off";
        this.hex.setAttribute("aria-label", "HEX colour value");

        // Apply HEX colour on Enter.
        this.hex.addEventListener("keydown", e => {

            if (e.key === "Enter") {

                e.preventDefault();

                this.applyHex();

                this.hex.blur();

            }

            if (e.key === "Escape") {

                this.hex.value = this.hslToHex(
                    this.hsl.h,
                    this.hsl.s,
                    this.hsl.l
                );

                this.hex.blur();

            }

        });

        // Apply HEX colour when leaving the input.
        this.hex.addEventListener("blur", () => {

            this.applyHex();

        });

        this.copy = el("button", "colour-picker-copy", footer, "COPY");
        this.copy.type = "button";

        this.trigger.addEventListener("click", () => {

            const open = this.popup.classList.toggle("active");

            this.trigger.setAttribute("aria-expanded", open);

        });


        this.popup.addEventListener("mouseleave", () => {

            this.popup.classList.remove("active");
            this.trigger.setAttribute("aria-expanded", "false");

        });

        this.wheel.addEventListener("pointerdown", e => {

            this.wheel.setPointerCapture(e.pointerId);
            this.updateFromWheel(e);
            this.isChanging = true

        });

        this.wheel.addEventListener("pointermove", e => {

            if (e.buttons === 1) this.updateFromWheel(e);

        });

        this.wheel.addEventListener("pointerup", e => {

            if (this.wheel.hasPointerCapture(e.pointerId)) {
                this.wheel.releasePointerCapture(e.pointerId);
            }

        });

        this.copy.addEventListener("click", () => {

            navigator.clipboard.writeText(this.hex.value);

            this.copy.textContent = "COPIED";

            setTimeout(() => {
                this.copy.textContent = "COPY";
            }, 1000);

        });

    }

    applyHex() {

        let hex = this.hex.value.trim();

        if (!hex.startsWith("#")) {
            hex = "#" + hex;
        }

        // Validate 3 or 6 digit HEX.
        if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(hex)) {

            this.hex.value = this.hslToHex(
                this.hsl.h,
                this.hsl.s,
                this.hsl.l
            );

            return;

        }

        this.hsl = this.hexToHSL(hex);

        this.updateColour();

    }

    updateFromWheel(e) {

        const rect = this.wheel.getBoundingClientRect();

        const x = e.clientX - rect.left - rect.width / 2;
        const y = e.clientY - rect.top - rect.height / 2;

        const radius = rect.width / 2;

        const distance = Math.sqrt(x * x + y * y);

        // Clamp pointer position to the wheel circumference.
        const clampedDistance = Math.min(distance, radius);

        // Calculate hue from the original pointer position.
        let hue = Math.atan2(y, x) * 180 / Math.PI;

        hue = (hue + 360) % 360;

        // Calculate saturation using the clamped distance.
        const saturation = (clampedDistance / radius) * 100;

        this.hsl.h = hue;
        this.hsl.s = saturation;

        this.updateColour();

    }

    colourToHex(colour) {

        const element = document.createElement("div");

        element.style.color = "";

        element.style.color = colour;

        if (!element.style.color) {
            throw new Error(`Invalid CSS colour: ${colour}`);
        }

        document.body.appendChild(element);

        const computedColour = getComputedStyle(element).color;

        element.remove();

        const values = computedColour.match(/[\d.]+/g);

        if (!values || values.length < 3) {
            throw new Error(`Unable to parse CSS colour: ${colour}`);
        }

        return "#" + values.slice(0, 3)
            .map(value => Math.round(Number(value))
                .toString(16)
                .padStart(2, "0"))
            .join("")
            .toUpperCase();

    }


    updateColour() {

        const { h, s, l } = this.hsl;

        const colour = `hsl(${h}, ${s}%, ${l}%)`;

        const hex = this.hslToHex(h, s, l);

        this.swatch.style.background = colour;

        this.hex.value = hex;

        // Update slider values and gradients.

        this.sliders.h.slider.value = h;
        this.sliders.s.slider.value = s;
        this.sliders.l.slider.value = l;

        this.sliders.h.value.textContent = `${Math.round(h)}°`;
        this.sliders.s.value.textContent = `${Math.round(s)}%`;
        this.sliders.l.value.textContent = `${Math.round(l)}%`;

        this.sliders.h.slider.style.background =
            "linear-gradient(to right, red, yellow, lime, cyan, blue, magenta, red)";

        this.sliders.s.slider.style.background =
            `linear-gradient(to right, hsl(${h},0%,${l}%), hsl(${h},100%,${l}%))`;

        this.sliders.l.slider.style.background =
            `linear-gradient(to right, hsl(${h},${s}%,0%), hsl(${h},${s}%,50%), hsl(${h},${s}%,100%))`;

        // Position the wheel marker.

        const angle = h * Math.PI / 180;
        const radius = s / 100 * 50;

        this.marker.style.left =
            `${50 + Math.cos(angle) * radius}%`;

        this.marker.style.top =
            `${50 + Math.sin(angle) * radius}%`;

        this.options.onChange(hex, { ...this.hsl });

    }

    hexToHSL(hex) {

        hex = hex.replace("#", "");

        if (hex.length === 3) {
            hex = hex.split("").map(c => c + c).join("");
        }

        const r = parseInt(hex.substring(0, 2), 16) / 255;
        const g = parseInt(hex.substring(2, 4), 16) / 255;
        const b = parseInt(hex.substring(4, 6), 16) / 255;

        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);

        let h = 0;
        let s = 0;
        let l = (max + min) / 2;

        if (max !== min) {

            const d = max - min;

            s = d / (1 - Math.abs(2 * l - 1));

            switch (max) {

                case r:
                    h = 60 * (((g - b) / d) % 6);
                    break;

                case g:
                    h = 60 * ((b - r) / d + 2);
                    break;

                case b:
                    h = 60 * ((r - g) / d + 4);
                    break;

            }

        }

        return {
            h: (h + 360) % 360,
            s: s * 100,
            l: l * 100
        };

    }

    hslToHex(h, s, l) {

        s /= 100;
        l /= 100;

        const a = s * Math.min(l, 1 - l);

        const f = n => {

            const k = (n + h / 30) % 12;

            const colour = l - a * Math.max(
                -1,
                Math.min(k - 3, 9 - k, 1)
            );

            return Math.round(255 * colour)
                .toString(16)
                .padStart(2, "0");

        };

        return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();

    }

    setColour(colour) {

        this.hsl = this.hexToHSL(
            this.colourToHex(colour)
        );

        this.updateColour();

    }

    destroy() {

        this.root.remove();

    }
}

export{ ColourPicker }