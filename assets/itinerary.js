// 2026 MASS Ayyappa Yatra — itinerary.
// Times are US Eastern (EST, UTC-05:00). Edit here if the plan changes.
// `radius` (metres) = how close the van must get before the stop is auto-marked "arrived".
// The home stop shows only "Troy, MI" (not the house address) because this site is public;
// logged-in swamis get the house name, pin and Directions from the database (info/home).
window.TRIP = {
  id: 'mass2026',
  title: 'MASS Ayyappa Yatra 2026',
  subtitle: 'Troy → Pittsburgh → Maryland → New Jersey → Troy',
  tz: 'America/New_York',
  utcOffset: '-05:00', // EST for the whole trip (Dec 26–28)
  stops: [
    { name: 'Start — Troy', city: 'Troy, MI', lat: 42.6056, lng: -83.1499, radius: 4000,
      depart: '2026-12-26T06:00:00-05:00', home: true, note: 'Bus arrives 4:30 AM' },
    { name: 'Sri Parasakthi Amman Temple', temple: true, city: 'Pontiac, MI', address: '551 W Kennett Rd, Pontiac, MI 48340',
      lat: 42.66391, lng: -83.32097, radius: 350,
      arrive: '2026-12-26T06:45:00-05:00', depart: '2026-12-26T07:30:00-05:00' },
    { name: 'Pilot Travel Center', icon: '☕', city: 'Richfield, OH', address: '5219 Brecksville Rd, Richfield, OH 44286',
      lat: 41.27635, lng: -81.62633, radius: 400,
      arrive: '2026-12-26T11:00:00-05:00', depart: '2026-12-26T11:45:00-05:00', note: 'Driver swap · coffee / tea break' },
    { name: 'Sri Venkateswara Temple', temple: true, city: 'Pittsburgh, PA', address: '1230 S McCully Dr, Pittsburgh, PA 15235',
      lat: 40.44104, lng: -79.80528, radius: 400,
      arrive: '2026-12-26T14:15:00-05:00', depart: '2026-12-26T15:15:00-05:00' },
    { name: 'Sri Bhaktha Anjaneya Temple', temple: true, city: 'Ijamsville, MD', address: '4143 Ayodhya Way, Ijamsville, MD 21754',
      lat: 39.34628, lng: -77.28898, radius: 400,
      arrive: '2026-12-26T19:15:00-05:00', depart: '2026-12-26T20:30:00-05:00' },
    { name: 'The Hotel at UMD', icon: '🏨', city: 'College Park, MD', address: '7777 Baltimore Ave, College Park, MD 20740',
      lat: 38.98698, lng: -76.93521, radius: 300,
      arrive: '2026-12-26T21:40:00-05:00', depart: '2026-12-27T07:30:00-05:00', note: 'Overnight stay' },
    { name: 'Sri Murugan Temple', temple: true, city: 'Lanham, MD', address: '6300 Princess Garden Pkwy, Lanham, MD 20706',
      lat: 38.96958, lng: -76.86761, radius: 250,
      arrive: '2026-12-27T07:45:00-05:00', depart: '2026-12-27T08:15:00-05:00' },
    { name: 'Sri Siva Vishnu Temple (SSVT)', temple: true, city: 'Lanham, MD', address: '6905 Cipriano Rd, Lanham, MD 20706',
      lat: 38.96701, lng: -76.85880, radius: 250,
      arrive: '2026-12-27T08:30:00-05:00', depart: '2026-12-27T14:00:00-05:00',
      final: true, note: 'Swamiye Saranam Ayyappa' },
    { name: 'Sri Guruvayurappan Temple', temple: true, city: 'Marlboro, NJ', address: '31 Wooleytown Rd, Marlboro Township, NJ 07751',
      lat: 40.37577, lng: -74.26247, radius: 400,
      arrive: '2026-12-27T18:30:00-05:00', depart: '2026-12-27T20:30:00-05:00',
      note: 'Then overnight drive home' },
    { name: 'Sunoco — Bedford', icon: '☕', city: 'Bedford, PA', address: '1152 Shed Rd, Bedford, PA 15522',
      lat: 40.03097, lng: -78.49275, radius: 400,
      arrive: '2026-12-28T00:01:00-05:00', note: 'Driver swap · overnight stop' },
    { name: 'Drop-off — Troy', city: 'Troy, MI', lat: 42.6056, lng: -83.1499, radius: 4000,
      arrive: '2026-12-28T07:30:00-05:00', home: true },
  ],
};
