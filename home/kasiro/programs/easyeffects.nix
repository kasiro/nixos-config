{ inputs, pkgs, ... }:
{
  home.packages = with pkgs; [
    easyeffects
    lsp-plugins
  ];
}
