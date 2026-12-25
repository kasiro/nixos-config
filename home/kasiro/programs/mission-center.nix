# home/kasiro/programs/mission-center.nix
{ pkgs, ... }:
let
  mission-center-fixed = pkgs.mission-center.overrideAttrs (old: {
    postPatch = (old.postPatch or "") + ''
      substituteInPlace src/performance_page/widgets/graph_widget_utils.rs \
        --replace-fail 'data[1].y' 'data.get(1).unwrap_or(&data[0]).y'
    '';
  });
in
{
  home.packages = [ mission-center-fixed ];
}
