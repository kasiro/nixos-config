{ pkgs, ... }: {
  home.packages = with pkgs; [
    (python3.withPackages (ps: with ps; [
      tomli
      tomli-w
      plyvel
      rich
      i3ipc
    ]))
  ];
}
