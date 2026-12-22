import {
  InkivayaEditor,
  type DomElementLike,
  type DomFactoryLike,
  type DomTextLike
} from '@inkiva/inkivaya'

/**
 * Zero-allocation adapter bridging the browser Document to `@inkiva/inkivaya`'s
 * DOM-free `DomFactoryLike` contract.
 */
export function createBrowserDomFactory(doc: Document = document): DomFactoryLike {
  return {
    createElement(tag: string): DomElementLike {
      return doc.createElement(tag) as unknown as DomElementLike
    },
    createElementNS(namespaceURI: string, tagName: string): DomElementLike {
      return doc.createElementNS(namespaceURI, tagName) as unknown as DomElementLike
    },
    createTextNode(text: string): DomTextLike {
      return doc.createTextNode(text) as unknown as DomTextLike
    }
  }
}

export function asDomElementLike(el: HTMLElement): DomElementLike {
  return el as unknown as DomElementLike
}

export function createInkivayaEditorInstance(): InkivayaEditor {
  return new InkivayaEditor()
}
