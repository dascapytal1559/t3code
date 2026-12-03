import UIKit

/// Fork: where the selected text under a view sits, so the app can keep a cited passage marked
/// after its text view gives the selection up. Rects are in the anchor's coordinates, and come
/// with the anchor's size: they hold only while the text is laid out as it was. The text on
/// each side of the selection comes too, for finding the passage in a file's source.
enum T3TextSelectionRects {
  /// UTF-16 units of text read on each side of the selection, to tell it from a passage like it.
  private static let contextLength = 400

  static func read(in anchor: UIView) -> [String: Any] {
    var rects: [[String: Double]] = []
    var before = ""
    var after = ""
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
      let text = (textView.text ?? "") as NSString
      let selected = textView.selectedRange
      if selected.location != NSNotFound, NSMaxRange(selected) <= text.length {
        let start = max(0, selected.location - contextLength)
        let end = min(text.length, NSMaxRange(selected) + contextLength)
        before = text.substring(with: NSRange(location: start, length: selected.location - start))
        after = text.substring(
          with: NSRange(location: NSMaxRange(selected), length: end - NSMaxRange(selected)))
      }
    }
    return [
      "width": Double(anchor.bounds.width), "height": Double(anchor.bounds.height), "rects": rects,
      "before": before, "after": after,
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
