{ pkgs, ... }: {
  home.packages = with pkgs; [
    voxtype
  ];
}
