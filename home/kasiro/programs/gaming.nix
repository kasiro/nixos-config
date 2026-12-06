{ pkgs, ... }: {
  home.packages = with pkgs; [
    lutris
    umu-launcher
  ];
}
