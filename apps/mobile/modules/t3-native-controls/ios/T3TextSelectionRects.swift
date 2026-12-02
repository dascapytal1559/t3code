import UIKit

/// Fork: where the selected text under a view sits, so the app can keep a cited passage marked
/// after its text view gives the selection up. Rects are in the anchor's coordinates, and come
/// with the anchor's size: they hold only while the text is laid out as it was.
enum T3TextSelectionRects {
  static func read(in anchor: UIView) -> [String: Any] {
    var rects: [[String: Double]] = []
    if let textView = selectedTextView(in: anchor), let range = textView.selectedTextRange {
      for selection in textView.selectionRects(for: range) {
        let rect = textView.convert(selection.rect, to: anchor)
        // The ends of a selection also report zero-width rects for its handles.
        guard !rect.isNull, !rect.isInfinite, rect.width >= 1, rect.height >= 1 else { continue }
        rects.append([
          "x": Double(rect.minX), "y": Double(rect.minY),
          "width": Double(rect.width), "height": Double(rect.height),
        ])
      }
    }
    return [
      "width": Double(anchor.bounds.width), "height": Double(anchor.bounds.height), "rects": rects,
    ]
  }

  private static func selectedTextView(in view: UIView) -> UITextView? {
    if let textView = view as? UITextView {
      return textView.selectedRange.length > 0 ? textView : nil
    }
    for subview in view.subviews {
      if let found = selectedTextView(in: subview) { return found }
    }
    return nil
  }
}
