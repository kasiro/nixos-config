# home/whitepeach/desktop/noctalia/noctalia.nix
{ pkgs, ... }:
{
  # Noctalia (бар, панели, обои) — niri запускает её через
  # spawn-at-startup в ../niri/config.kdl.
  programs.noctalia = {
    enable = true;
    package = pkgs.noctalia;
    settings = ./settings.toml;
  };
}
