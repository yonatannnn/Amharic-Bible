import 'package:flutter_test/flutter_test.dart';
import 'package:amharic_bible/services/ethiopic.dart';
import 'package:amharic_bible/services/gitsawe.dart';

EthiopianDate g(int y, int m, int d) => gregorianToEthiopian(y, m, d);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('ፋሲካ matches the published dates', () {
    const known = [
      [2024, 5, 5], [2025, 4, 20], [2026, 4, 12], [2027, 5, 2], [2028, 4, 16],
    ];
    for (final k in known) {
      expect(fasikaJDN(k[0]), gregorianToJDN(k[0], k[1], k[2]), reason: '${k[0]}');
    }
  });

  test('Ethiopian ⇄ JDN round-trips', () {
    final s = gregorianToJDN(2024, 1, 1);
    for (var j = s; j < s + 365 * 5; j++) {
      expect(ethiopianToJDN(jdnToEthiopian(j)), j);
    }
  });

  test('movable readings land on the same days as the bot and the web', () async {
    final svc = GitsaweService.instance;
    await svc.today(g(2026, 11, 30)); // loads the bundled data

    expect(svc.movableFor(g(2026, 11, 30)), isNull); // ኅዳር ፳፩ ጽዮን — fixed day
    expect(svc.movableFor(g(2026, 12, 20))?['title'], 'ስብከት (እሑድ)');
    expect(svc.movableFor(g(2027, 1, 3))?['title'], 'ኖላዊ (እሑድ)');
    expect(svc.movableFor(g(2027, 2, 22))?['title'], 'ዘነነዌ ሰኑይ');
    expect(svc.movableFor(g(2027, 3, 7))?['title'], 'ዘወረደ (እሑድ)');
    expect(svc.movableFor(g(2027, 5, 2))?['title'], 'ትንሣኤ (እሑድ)');
  });
}
