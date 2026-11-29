// Stands in for the ELK layout engine the diagram library can load for "layout: elk"
// diagrams. That engine is licensed EPL-2.0 or GPL-3.0, so it is not shipped with the app;
// a diagram that asks for it cannot be drawn, and the chat shows its code instead.

export default class ElkUnavailable {
  constructor() {
    throw new Error('The ELK layout is not included in this app.')
  }
}
