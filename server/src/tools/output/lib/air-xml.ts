import { SaxesParser } from "saxes";

/** An AIR descriptor element with its text content and source offsets. */
export type AirXmlNode = {
    name: string;
    text: string;
    children: AirXmlNode[];
    /** Offset of the opening `<`. */
    start: number;
    /** Offset just past the opening tag. */
    openEnd: number;
    /** Offset of the closing `</`, or openEnd for a self-closing element. */
    closeStart: number;
    /** Offset just past the closing tag. */
    end: number;
    selfClosing: boolean;
};

/**
 * Parses AIR descriptor XML into a tree that keeps text content and source offsets for lossless edits.
 * @param xml Descriptor source.
 * @returns The root element, if present.
 */
export function parseAirXml(xml: string): AirXmlNode | undefined {
    let root: AirXmlNode | undefined;
    const stack: AirXmlNode[] = [];
    const parser = new SaxesParser({ xmlns: true });
    parser.on("opentag", (tag) => {
        const openEnd = parser.position;
        const node: AirXmlNode = {
            name: tag.local ?? tag.name,
            text: "",
            children: [],
            start: xml.lastIndexOf("<", openEnd - 1),
            openEnd,
            closeStart: openEnd,
            end: openEnd,
            selfClosing: tag.isSelfClosing,
        };
        if (stack.length) {
            stack[stack.length - 1].children.push(node);
        } else {
            root = node;
        }
        stack.push(node);
    });
    /**
     * Adds XML text to every open element's content.
     * @param content XML text or CDATA content.
     * @returns Nothing.
     */
    const addText = (content: string) => {
        for (const node of stack) {
            node.text += content;
        }
    };
    parser.on("text", addText);
    parser.on("cdata", addText);
    parser.on("closetag", () => {
        const node = stack.pop();
        if (node) {
            node.end = parser.position;
            if (!node.selfClosing) {
                // Search before position so a parent's closing tag that starts exactly at position is not matched.
                node.closeStart = Math.max(node.openEnd, xml.lastIndexOf("</", parser.position - 1));
            }
        }
    });
    parser.write(xml).close();
    return root;
}
