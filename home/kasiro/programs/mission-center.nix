{ pkgs, ... }:

let
  # Патч для src/performance_page/widgets/graph_widget_utils.rs
  # Заменяет небезопасный доступ data[1] на безопасный вариант с проверкой длины.
  missionCenterPatch = pkgs.writeText "mission-center-fix-index.patch" ''
    --- a/src/performance_page/widgets/graph_widget_utils.rs
    +++ b/src/performance_page/widgets/graph_widget_utils.rs
    @@ -335,7 +335,7 @@
                         let point = Point::new(
                             x,
    -                        data[1].y,
    +                        data.get(1).copied().unwrap_or(data[0]).y,
                         );
    '';

in
{
  nixpkgs.overlays = [
    (final: prev: {
      mission-center = prev.mission-center.overrideAttrs (old: {
        patches = (old.patches or []) ++ [ missionCenterPatch ];
      });
    })
  ];
}
