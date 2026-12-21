{pkgs, ... }: {
  programs.chromium = {
    enable = true;
    package = pkgs.chromium.override {
      enableWideVine = true;
    };
    commandLineArgs = [
      "--ozone-platform=wayland"      # Нативный Wayland (не XWayland)
      "--gtk-version=4"
    ];
    extensions = [
      { id = "majdfhpaihoncoakbjgbdhglocklcgno"; } # vpn
      { id = "hkgfoiooedgoejojocmhlaklaeopbecg"; } # picture in picture
      { id = "gighmmpiobklfepjocnamgkkbiglidom"; } # adblock
    ];
  };
}
#
