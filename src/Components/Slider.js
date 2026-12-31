
class Slider {

    constructor(container, options = {}) {

        this.container = document.createElement("div")
        this.container.id = container
        this.container.className = "sliderContainer"

        this.options = {
            label: options.label || "",
            min: options.min ?? 0,
            max: options.max ?? 100,
            step: options.step ?? 1,
            value: options.value ?? 50,
            background: options.background || "",
            onChange: options.onChange || (() => {})
        };

        this.value = this.options.value;

        this.createElements();
        this.update();

    }

    createElements() {

        const el = (tag, className, parent, text) => {

            const element = document.createElement(tag);

            if (className) element.className = className;
            if (text !== undefined) element.textContent = text;
            if (parent) parent.appendChild(element);

            return element;

        };

        this.root = el(
            "div",
            "colour-picker-control",
            this.container
        );

        this.label = el(
            "div",
            "colour-picker-label",
            this.root
        );

        el("span", "", this.label, this.options.label);

        this.output = el(
            "span",
            "colour-picker-value",
            this.label
        );

        this.slider = el(
            "input",
            "colour-picker-slider",
            this.root
        );

        this.slider.type = "range";
        this.slider.min = this.options.min;
        this.slider.max = this.options.max;
        this.slider.step = this.options.step;

        this.slider.addEventListener("input", () => {

            this.value = Number(this.slider.value);

            this.update();

            this.options.onChange(this.value);

        });

    }

    update() {

        this.slider.value = this.value;

        this.output.textContent = `${this.value}${this.options.label === "Hue" ? "°" : this.options.label === "Percent" ? "%" : ""}`;

        if (this.options.background) {

            this.slider.style.background = this.options.background;

        }

    }

    setValue(value, background) {

        this.value = Math.max(
            this.options.min,
            Math.min(this.options.max, Number(value))
        );

        if (background !== undefined) {
            this.options.background = background;
        }

        this.update();

    }

    setBackground(background) {

        this.options.background = background;

        this.slider.style.background = background;

    }

    destroy() {

        this.root.remove();

    }

}

export { Slider };
