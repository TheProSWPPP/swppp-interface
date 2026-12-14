const gis = "https://services5.arcgis.com/7weheFjxuNkGGiZi/arcgis/rest/services/";
export const layers = {
  soil: [gis + "USA_Soils_Map_Units/FeatureServer/0", "muname,MUSYM,drclassdcd,hydgrpdcd"],
  flood: [gis + "USA_Flood_Hazard_Areas_view/FeatureServer/0", "FLD_ZONE,ZONE_SUBTY,SFHA_TF"],
  wetlands: [
    "https://fwspublicservices.wim.usgs.gov/wetlandsmapservice/rest/services/Wetlands/MapServer/0",
    "ATTRIBUTE,WETLAND_TYPE",
  ],
  ms4: [
    "https://services3.arcgis.com/ghsX9CKghMvyYjBU/arcgis/rest/services/dow_ms4/FeatureServer/0",
    "Name,Permittee,KPDES",
  ],
};
