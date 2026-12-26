/** Made-up files to try things out on. */
export const EXAMPLES: ReadonlyArray<{ id: string; name: string; about: string; file: string; text: string }> = [
  {
    id: 'orders', name: 'Orders', about: 'Commas, with a few things to clean up', file: 'orders.csv',
    text: `Order,Customer,City,Ordered,Item,Qty,Price,Paid
00121,Dana Reed,Lisbon,2026-11-02,Desk lamp,2,$34.00,true
00122,Omar Haddad,Oslo,2026-11-02,"Shelf, oak",1,"$1,180.00",true
00123,Mia Chen,oslo,2026-11-03,Desk lamp,1,$34.00,false
00124,Ivo Novak,Prague,2026-11-05,Notebook,12,$4.25,true
00125,Dana Reed,Lisbon,2026-11-06,Chair,4,$89.50,true
00125,Dana Reed,Lisbon,2026-11-06,Chair,4,$89.50,true
00126,Lena Fischer,Vienna,2026-11-09,Notebook,3,$4.25,true
00127,Omar Haddad,Oslo,2026-11-10,Rug,1,$210.00,false
00128,Sofia Rossi,Turin,2026-11-12,Chair,2,$89.50,true
00129,Mia Chen,Oslo,2026-11-12,Desk lamp,6,$31.00,true
00130,Ivo Novak,Prague,2026-11-15,Rug,1,call for price,false
00131,Lena Fischer,Vienna,2026-11-18,"Shelf, pine",2,$640.00,true
00132,Noah Berg,Bergen,2026-11-20,Notebook,20,$3.95,true
`,
  },
  {
    id: 'disk', name: 'Disk space', about: 'Lined up with spaces, copied from a terminal', file: 'disk.txt',
    text: `Filesystem      Size  Used Avail Use% Mounted on
/dev/disk1s1    460G  212G  248G  47% /
/dev/disk1s4    460G  3.1G  248G   2% /private/var/vm
/dev/disk2s2    1.8T  1.2T  600G  67% /Volumes/Photo archive
/dev/disk3s1     64G   48G   16G  75% /Volumes/Camera
nas:/backups    7.3T  5.9T  1.4T  81% /mnt/backups
`,
  },
  {
    id: 'log', name: 'Server log', about: 'A time, a level and a message on each line', file: 'server.log',
    text: `2026-12-24 08:00:01,204 INFO web.start - Listening on port 8080
2026-12-24 08:00:07,618 INFO web.request - GET /index.html 200 in 12 ms
2026-12-24 08:01:15,002 WARNING cache.store - Nearly full, 91% used
2026-12-24 08:02:44,730 ERROR mail.send - Could not reach the mail server
Traceback (most recent call last):
  File "mail.py", line 88, in send
TimeoutError: no answer after 30 s
2026-12-24 08:02:45,101 INFO mail.queue - Will try again in 60 s
2026-12-24 08:03:45,377 INFO mail.send - Sent 3 messages
`,
  },
  {
    id: 'plants', name: 'Plant list', about: 'Names and values, one group for each plant', file: 'plants.txt',
    text: `Name: Snake plant
Light: Low to bright
Water every: 14 days
Bought: March 3, 2026
Price: $18.00

Name: Basil
Light: Full sun
Water every: 2 days
Bought: May 21, 2026
Price: $3.50

Name: Monstera
Light: Bright, not direct
Water every: 9 days
Bought: January 17, 2026
Price: $42.00
`,
  },
  {
    id: 'books', name: 'Books', about: 'JSON from a web service', file: 'books.json',
    text: `{
  "page": 1,
  "books": [
    {"id": "b-01", "title": "The Long Harbor", "author": {"name": "Ada Lund", "country": "Norway"}, "pages": 312, "tags": ["fiction", "sea"], "rating": 4.2},
    {"id": "b-02", "title": "Bread at Home", "author": {"name": "Luca Moretti", "country": "Italy"}, "pages": 208, "tags": ["cooking"], "rating": 4.7},
    {"id": "b-03", "title": "Small Engines", "author": {"name": "Ruth Okoye", "country": "Nigeria"}, "pages": 455, "tags": [], "rating": null},
    {"id": "b-04", "title": "Night Trains", "author": {"name": "Ada Lund", "country": "Norway"}, "pages": 276, "tags": ["travel", "rail"], "rating": 3.9}
  ]
}
`,
  },
  {
    id: 'trails', name: 'Trail table', about: 'A Markdown table with notes around it', file: 'trails.md',
    text: `# Day hikes

Distances are there and back.

| Trail        | Distance | Climb  | Time | Open       |
|--------------|---------:|-------:|-----:|------------|
| Ridge loop   |   9.4 km |  420 m | 3:10 | 2026-04-15 |
| Lake path    |   5.1 km |   60 m | 1:25 | 2026-01-01 |
| Old quarry   |  12.8 km |  610 m | 4:30 | 2026-05-01 |
| Pine hollow  |   7.0 km |  180 m | 2:05 | 2026-03-20 |

Check the weather first.
`,
  },
];
