import ExpoModulesCore
import UIKit

struct SeatTabMenuAction: Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var image: String?
}

struct SeatTab: Record {
  @Field var key: String = ""
  @Field var accessibilityLabel: String = ""
  /// An SF Symbol, drawn in the bar's tint like upstream's tabs.
  @Field var symbol: String?
  /// Or an agent's letter on a tile of its colour, drawn in its own colours.
  @Field var letter: String?
  @Field var letterColor: UIColor?
  /// The agent's status, as a dot on its tile's corner. UIKit's badge can't carry it: the Liquid
  /// Glass bar draws every badge red.
  @Field var dotColor: UIColor?
  /// Shown on a long press.
  @Field var menu: [SeatTabMenuAction] = []
}

private final class SeatTabBar: UITabBar {
  var onLayout: (() -> Void)?

  override func layoutSubviews() {
    super.layoutSubviews()
    onLayout?()
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    invalidateIntrinsicContentSize()
  }
}

/**
 * Fork: the iPhone's bottom nav without a home. It is upstream's workspace tab bar
 * (T3SidebarTabBarView: the same UITabBar, placement and icon box) carrying the fork's seats:
 * agents as letter tiles with a status dot and a long-press menu, then Workers, Usage, Settings.
 */
final class T3SeatTabBarView: ExpoView, UITabBarDelegate, UIContextMenuInteractionDelegate {
  let onSelect = EventDispatcher()
  let onMenuAction = EventDispatcher()
  /// How far the bar reaches up from this view's bottom edge, home indicator strip included.
  let onBarLayout = EventDispatcher()
  private let tabBar = SeatTabBar()
  private var seatTabs: [SeatTab] = []
  private var itemsByKey: [String: UITabBarItem] = [:]
  private var imageSignatures: [String: String] = [:]
  private var reportedBarHeight: CGFloat = -1

  var seats: [SeatTab] = [] { didSet { updateItems() } }
  var selectedSeat: String? { didSet { updateSelection() } }
  var selectedColor: UIColor = .systemBlue { didSet { tabBar.tintColor = selectedColor } }
  var appearance = "light" {
    didSet { overrideUserInterfaceStyle = appearance == "dark" ? .dark : .light }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    tabBar.itemPositioning = .fill
    tabBar.delegate = self
    tabBar.translatesAutoresizingMaskIntoConstraints = false
    addSubview(tabBar)
    NSLayoutConstraint.activate([
      tabBar.leadingAnchor.constraint(equalTo: leadingAnchor),
      tabBar.trailingAnchor.constraint(equalTo: trailingAnchor),
      tabBar.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
    tabBar.onLayout = { [weak self] in self?.reportBarHeight() }
    tabBar.addInteraction(UIContextMenuInteraction(delegate: self))
  }

  private func updateItems() {
    let previousKeys = seatTabs.map(\.key)
    seatTabs = seats
    var items: [UITabBarItem] = []
    for (index, seat) in seats.enumerated() {
      let item = itemsByKey[seat.key] ?? UITabBarItem(title: nil, image: nil, tag: index)
      item.tag = index
      item.accessibilityLabel = seat.accessibilityLabel
      let signature = [seat.symbol, seat.letter, seat.letterColor?.description, seat.dotColor?.description]
        .map { $0 ?? "" }.joined(separator: "|")
      if imageSignatures[seat.key] != signature {
        imageSignatures[seat.key] = signature
        item.image = image(for: seat)
      }
      itemsByKey[seat.key] = item
      items.append(item)
    }
    let keys = seats.map(\.key)
    for key in itemsByKey.keys where !keys.contains(key) {
      itemsByKey[key] = nil
      imageSignatures[key] = nil
    }
    if keys != previousKeys { tabBar.items = items }
    updateSelection()
  }

  private func image(for seat: SeatTab) -> UIImage? {
    if let letter = seat.letter {
      return letterTile(letter, color: seat.letterColor ?? .systemGray, dot: seat.dotColor)
    }
    return tabIcon(UIImage(systemName: seat.symbol ?? "circle"))
  }

  // Upstream's icon box: symbols and bitmaps share one 28pt canvas, the glyph fitted to 24pt.
  private func tabIcon(_ image: UIImage?) -> UIImage? {
    guard let image else { return nil }
    let canvas = CGSize(width: 28, height: 28)
    let scale = min(24 / image.size.width, 24 / image.size.height)
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    return UIGraphicsImageRenderer(size: canvas).image { _ in
      image.draw(in: CGRect(x: (canvas.width - size.width) / 2, y: (canvas.height - size.height) / 2, width: size.width, height: size.height))
    }.withRenderingMode(.alwaysTemplate)
  }

  // The agent's tile as the app draws it elsewhere: its letter on a faint square of its colour,
  // with its status dot on the top corner, cut out from the tile so it reads on any bar.
  private func letterTile(_ letter: String, color: UIColor, dot: UIColor?) -> UIImage {
    let canvas = CGSize(width: 28, height: 28)
    let tile = CGRect(x: 2, y: 2, width: 24, height: 24)
    return UIGraphicsImageRenderer(size: canvas).image { context in
      color.withAlphaComponent(0.15).setFill()
      UIBezierPath(roundedRect: tile, cornerRadius: 7).fill()
      let text = NSAttributedString(
        string: letter,
        attributes: [.font: UIFont.systemFont(ofSize: 15, weight: .bold), .foregroundColor: color]
      )
      let size = text.size()
      text.draw(at: CGPoint(x: tile.midX - size.width / 2, y: tile.midY - size.height / 2))
      guard let dot else { return }
      let center = CGPoint(x: tile.maxX - 2.5, y: tile.minY + 2.5)
      context.cgContext.setBlendMode(.clear)
      UIBezierPath(arcCenter: center, radius: 6.5, startAngle: 0, endAngle: .pi * 2, clockwise: true).fill()
      context.cgContext.setBlendMode(.normal)
      dot.setFill()
      UIBezierPath(arcCenter: center, radius: 4.5, startAngle: 0, endAngle: .pi * 2, clockwise: true).fill()
    }.withRenderingMode(.alwaysOriginal)
  }

  private func updateSelection() {
    let item = selectedSeat.flatMap { itemsByKey[$0] }
    guard tabBar.selectedItem !== item else { return }
    tabBar.selectedItem = item
  }

  private func reportBarHeight() {
    let height = bounds.height - tabBar.frame.minY
    guard height > 0, abs(height - reportedBarHeight) >= 0.5 else { return }
    reportedBarHeight = height
    onBarLayout(["height": height])
  }

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    tabBar.hitTest(convert(point, to: tabBar), with: event)
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    updateSelection()
  }

  func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    guard seatTabs.indices.contains(item.tag) else { return }
    onSelect(["seat": seatTabs[item.tag].key])
  }

  // MARK: Long-press menus

  /// The bar's seat buttons in order. UIKit draws them as controls; pressing one adds a magnified
  /// copy of the row for the glass lens, whose frames don't match their own bounds.
  private func seatButtons() -> [UIView] {
    func controls(in view: UIView) -> [UIView] {
      view.subviews.filter { !$0.isHidden }.flatMap { subview -> [UIView] in
        subview is UIControl ? [subview] : controls(in: subview)
      }
    }
    return controls(in: tabBar)
      .filter {
        let size = tabBar.convert($0.bounds, from: $0).size
        return abs(size.width - $0.bounds.width) < 1 && abs(size.height - $0.bounds.height) < 1
      }
      .sorted { tabBar.convert($0.bounds, from: $0).minX < tabBar.convert($1.bounds, from: $1).minX }
  }

  private func seatIndex(at location: CGPoint) -> Int? {
    let buttons = seatButtons()
    guard buttons.count == seatTabs.count else { return nil }
    return buttons.firstIndex { tabBar.convert($0.bounds, from: $0).insetBy(dx: 0, dy: -12).contains(location) }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard let index = seatIndex(at: location) else { return nil }
    let seat = seatTabs[index]
    guard !seat.menu.isEmpty else { return nil }
    let key = seat.key
    let actions = seat.menu.map { action in
      UIAction(
        title: action.title,
        image: action.image.flatMap { UIImage(systemName: $0) }
      ) { [weak self] _ in
        self?.onMenuAction(["seat": key, "action": action.id])
      }
    }
    return UIContextMenuConfiguration(identifier: NSNumber(value: index), previewProvider: nil) { _ in
      UIMenu(children: actions)
    }
  }

  func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    guard let index = (configuration.identifier as? NSNumber)?.intValue else { return nil }
    let buttons = seatButtons()
    guard buttons.indices.contains(index) else { return nil }
    let button = buttons[index]
    let parameters = UIPreviewParameters()
    parameters.backgroundColor = .clear
    parameters.visiblePath = UIBezierPath(roundedRect: button.bounds, cornerRadius: button.bounds.height / 2)
    return UITargetedPreview(view: button, parameters: parameters)
  }
}
