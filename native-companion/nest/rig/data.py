"""Front-view landmarks traced against the five character turnarounds.

Coordinates are normalized within each sprite's alpha >= 128 bounds. Left and
right refer to the character. The last value is the influence radius as a
fraction of sprite height. Parents precede their children, and the first child
of a joint defines its primary segment for weighting.
"""

from .core import Point, SkinRegion


type JointSpec = tuple[str, str | None, float, float, float]
type Rect = tuple[float, float, float, float]


_SKELETONS: dict[str, tuple[JointSpec, ...]] = {
    "blue-whale-pet.png": (
        ("pelvis", None, .500, .731, .155),
        ("spine", "pelvis", .500, .609, .125),
        ("neck", "spine", .500, .527, .155),
        ("head", "neck", .496, .316, .217),
        ("hood_top", "head", .490, .116, .032),
        ("hood_tip", "hood_top", .545, .033, .043),
        ("hood_fin_l", "head", .819, .259, .045),
        ("hood_fin_l_tip", "hood_fin_l", .931, .317, .039),
        ("hood_fin_r", "head", .173, .259, .045),
        ("hood_fin_r_tip", "hood_fin_r", .062, .317, .039),
        ("arm_l", "spine", .651, .558, .050),
        ("forearm_l", "arm_l", .730, .630, .049),
        ("hand_l", "forearm_l", .802, .691, .034),
        ("hand_tip_l", "hand_l", .832, .727, .025),
        ("arm_r", "spine", .350, .556, .053),
        ("forearm_r", "arm_r", .272, .627, .048),
        ("hand_r", "forearm_r", .200, .691, .035),
        ("hand_tip_r", "hand_r", .181, .728, .025),
        ("thigh_l", "pelvis", .571, .790, .067),
        ("shin_l", "thigh_l", .577, .868, .044),
        ("foot_l", "shin_l", .577, .948, .043),
        ("thigh_r", "pelvis", .425, .790, .067),
        ("shin_r", "thigh_r", .421, .868, .044),
        ("foot_r", "shin_r", .414, .948, .043),
        ("hair_l", "head", .774, .431, .067),
        ("hair_l_tip", "hair_l", .922, .762, .073),
        ("hair_r", "head", .222, .435, .067),
        ("hair_r_tip", "hair_r", .081, .755, .073),
    ),
    "deepseek-standard-pet.png": (
        ("pelvis", None, .499, .419, .133),
        ("spine", "pelvis", .499, .305, .081),
        ("neck", "spine", .476, .201, .047),
        ("head", "neck", .473, .121, .078),
        ("crown", "head", .475, .055, .062),
        ("arm_l", "spine", .628, .236, .038),
        ("forearm_l", "arm_l", .653, .350, .031),
        ("hand_l", "forearm_l", .762, .420, .028),
        ("hand_tip_l", "hand_l", .838, .460, .020),
        ("arm_r", "spine", .364, .236, .038),
        ("forearm_r", "arm_r", .333, .347, .031),
        ("hand_r", "forearm_r", .221, .421, .028),
        ("hand_tip_r", "hand_r", .124, .459, .020),
        ("thigh_l", "pelvis", .566, .492, .074),
        ("shin_l", "thigh_l", .561, .741, .041),
        ("foot_l", "shin_l", .534, .966, .034),
        ("thigh_r", "pelvis", .426, .492, .074),
        ("shin_r", "thigh_r", .397, .744, .041),
        ("foot_r", "shin_r", .415, .966, .034),
        ("hair_l", "head", .611, .144, .067),
        ("hair_l_tip", "hair_l", .883, .414, .055),
        ("hair_r", "head", .336, .147, .069),
        ("hair_r_tip", "hair_r", .110, .420, .054),
        ("tail", "pelvis", .759, .704, .052),
        ("tail_mid", "tail", .856, .793, .044),
        ("tail_tip", "tail_mid", .960, .907, .038),
        ("tail_fluke_r", "tail_mid", .639, .883, .042),
    ),
    "gpt-standard-pet.png": (
        ("pelvis", None, .500, .383, .128),
        ("spine", "pelvis", .495, .270, .080),
        ("neck", "spine", .499, .184, .055),
        ("head", "neck", .495, .125, .083),
        ("crown", "head", .495, .055, .067),
        ("arm_l", "spine", .631, .228, .046),
        ("forearm_l", "arm_l", .679, .352, .041),
        ("hand_l", "forearm_l", .730, .454, .031),
        ("hand_tip_l", "hand_l", .749, .498, .022),
        ("arm_r", "spine", .382, .228, .046),
        ("forearm_r", "arm_r", .326, .352, .041),
        ("hand_r", "forearm_r", .277, .452, .031),
        ("hand_tip_r", "hand_r", .252, .497, .022),
        ("thigh_l", "pelvis", .580, .473, .066),
        ("shin_l", "thigh_l", .566, .711, .055),
        ("foot_l", "shin_l", .537, .926, .035),
        ("thigh_r", "pelvis", .424, .473, .066),
        ("shin_r", "thigh_r", .421, .720, .055),
        ("foot_r", "shin_r", .468, .971, .036),
        ("hair_l", "head", .620, .119, .066),
        ("hair_l_tip", "hair_l", .858, .577, .060),
        ("hair_r", "head", .371, .126, .067),
        ("hair_r_tip", "hair_r", .121, .568, .061),
        ("tail", "pelvis", .164, .899, .045),
        ("tail_mid", "tail", .226, .814, .046),
        ("tail_tip", "tail_mid", .467, .717, .038),
        ("wing_l", "spine", .670, .274, .043),
        ("wing_l_mid", "wing_l", .776, .192, .051),
        ("wing_l_tip", "wing_l_mid", .982, .410, .050),
        ("wing_r", "spine", .327, .271, .044),
        ("wing_r_mid", "wing_r", .231, .192, .051),
        ("wing_r_tip", "wing_r_mid", .018, .410, .050),
    ),
    "claude-standard-pet.png": (
        ("pelvis", None, .518, .341, .132),
        ("spine", "pelvis", .507, .260, .080),
        ("neck", "spine", .525, .155, .053),
        ("head", "neck", .483, .098, .073),
        ("crown", "head", .480, .039, .065),
        ("arm_l", "spine", .630, .207, .040),
        ("forearm_l", "arm_l", .686, .331, .038),
        ("hand_l", "forearm_l", .736, .447, .029),
        ("hand_tip_l", "hand_l", .758, .497, .022),
        ("arm_r", "spine", .374, .218, .044),
        ("forearm_r", "arm_r", .303, .316, .043),
        ("hand_r", "forearm_r", .335, .273, .026),
        ("hand_tip_r", "hand_r", .365, .249, .021),
        ("thigh_l", "pelvis", .572, .464, .082),
        ("shin_l", "thigh_l", .566, .717, .042),
        ("foot_l", "shin_l", .535, .967, .036),
        ("thigh_r", "pelvis", .438, .465, .082),
        ("shin_r", "thigh_r", .427, .718, .043),
        ("foot_r", "shin_r", .421, .969, .034),
        ("hair_l", "head", .607, .112, .068),
        ("hair_l_tip", "hair_l", .898, .480, .057),
        ("hair_r", "head", .364, .124, .069),
        ("hair_r_tip", "hair_r", .108, .482, .057),
    ),
    "starcat-standard-pet.png": (
        ("pelvis", None, .472, .371, .112),
        ("spine", "pelvis", .486, .275, .078),
        ("neck", "spine", .506, .187, .051),
        ("head", "neck", .490, .117, .071),
        ("crown", "head", .479, .063, .073),
        ("arm_l", "spine", .634, .220, .040),
        ("forearm_l", "arm_l", .709, .328, .046),
        ("hand_l", "forearm_l", .851, .418, .028),
        ("hand_tip_l", "hand_l", .914, .446, .021),
        ("arm_r", "spine", .364, .234, .040),
        ("forearm_r", "arm_r", .268, .314, .039),
        ("hand_r", "forearm_r", .345, .218, .028),
        ("hand_tip_r", "hand_r", .424, .192, .021),
        ("thigh_l", "pelvis", .582, .480, .060),
        ("shin_l", "thigh_l", .556, .693, .039),
        ("foot_l", "shin_l", .555, .953, .039),
        ("thigh_r", "pelvis", .415, .482, .060),
        ("shin_r", "thigh_r", .398, .701, .039),
        ("foot_r", "shin_r", .424, .954, .039),
        ("hair_l", "head", .659, .126, .066),
        ("hair_l_tip", "hair_l", .914, .446, .058),
        ("hair_r", "head", .355, .128, .065),
        ("hair_r_tip", "hair_r", .135, .436, .056),
        ("tail", "pelvis", .337, .600, .047),
        ("tail_mid", "tail", .206, .671, .043),
        ("tail_tip", "tail_mid", .280, .748, .038),
    ),
}


def _polygon(*points: Point) -> tuple[Point, ...]:
    return points


def _rect(bounds: Rect) -> tuple[Point, ...]:
    left, top, right, bottom = bounds
    return _polygon((left, top), (right, top), (right, bottom), (left, bottom))


def _center(bounds: Rect) -> Point:
    left, top, right, bottom = bounds
    return (left + right) / 2, (top + bottom) / 2


# The eye and mouth boxes follow the actual line art. In an asymmetric face
# the boxes deliberately sit at different heights. Regions are layered from
# broad garments to individual facial details, with feathered boundaries.
_FEATURES: dict[str, tuple[Rect, Rect, Rect]] = {
    "blue-whale-pet.png": (
        (.340, .405, .445, .474), (.554, .404, .659, .474), (.480, .487, .520, .496),
    ),
    "deepseek-standard-pet.png": (
        (.392, .132, .447, .151), (.499, .122, .553, .142), (.461, .164, .502, .180),
    ),
    "gpt-standard-pet.png": (
        (.427, .124, .474, .139), (.511, .110, .554, .128), (.481, .149, .516, .157),
    ),
    "claude-standard-pet.png": (
        (.425, .086, .470, .106), (.514, .075, .556, .093), (.482, .111, .520, .120),
    ),
    "starcat-standard-pet.png": (
        (.410, .124, .467, .146), (.512, .107, .567, .130), (.482, .148, .523, .157),
    ),
}

# The last bend lies on the visible central lock, which is asymmetric on
# several of the designs. It is anchored independently of the face pivot.
_FRINGE_TIPS: dict[str, Point] = {
    "blue-whale-pet.png": (.512, .435),
    "deepseek-standard-pet.png": (.474, .133),
    "gpt-standard-pet.png": (.494, .121),
    "claude-standard-pet.png": (.451, .084),
    "starcat-standard-pet.png": (.476, .125),
}

# Each entry contains the face, bangs, and the two outer hair masses. The
# hair polygons follow their visible silhouette instead of spanning the face.
_HEAD_MATERIALS = {
    "blue-whale-pet.png": (
        _polygon((.337,.387),(.658,.384),(.692,.477),(.615,.514),(.393,.515),(.309,.477)),
        _polygon((.345,.262),(.635,.262),(.675,.394),(.557,.407),(.525,.448),(.461,.448),(.427,.389),(.333,.399)),
        _polygon((.626,.315),(.775,.311),(.857,.442),(.926,.619),(.999,.747),(.883,.832),(.733,.779),(.803,.653),(.688,.555)),
        _polygon((.223,.315),(.374,.323),(.307,.528),(.194,.650),(.273,.774),(.139,.836),(.010,.770),(.080,.605),(.138,.448)),
    ),
    "deepseek-standard-pet.png": (
        _polygon((.374,.121),(.568,.114),(.572,.158),(.530,.184),(.473,.192),(.415,.179),(.377,.155)),
        _polygon((.349,.072),(.562,.066),(.605,.112),(.558,.124),(.528,.111),(.475,.142),(.438,.122),(.374,.131)),
        _polygon((.552,.102),(.656,.119),(.693,.196),(.803,.245),(.894,.288),(.969,.398),(.870,.460),(.790,.402),(.720,.375),(.688,.300),(.608,.208)),
        _polygon((.346,.106),(.417,.113),(.371,.188),(.340,.257),(.277,.359),(.198,.407),(.127,.461),(.020,.400),(.092,.293),(.202,.223),(.299,.188)),
    ),
    "gpt-standard-pet.png": (
        _polygon((.406,.116),(.567,.102),(.580,.134),(.548,.159),(.502,.171),(.451,.157),(.416,.141)),
        _polygon((.383,.070),(.557,.057),(.593,.109),(.552,.119),(.496,.126),(.455,.119),(.411,.137),(.383,.113)),
        _polygon((.552,.110),(.660,.105),(.690,.192),(.765,.260),(.814,.390),(.897,.462),(.906,.593),(.845,.593),(.767,.510),(.734,.433),(.670,.357),(.650,.279),(.579,.174)),
        _polygon((.345,.106),(.425,.113),(.421,.176),(.366,.279),(.304,.359),(.272,.433),(.230,.515),(.162,.594),(.096,.583),(.122,.475),(.176,.404),(.214,.300),(.275,.239),(.319,.174)),
    ),
    "claude-standard-pet.png": (
        _polygon((.403,.083),(.564,.065),(.572,.102),(.544,.126),(.496,.136),(.448,.125),(.411,.106)),
        _polygon((.377,.021),(.536,.010),(.575,.054),(.545,.076),(.497,.083),(.449,.090),(.405,.103),(.377,.078)),
        _polygon((.548,.061),(.646,.078),(.680,.177),(.785,.255),(.858,.312),(.932,.407),(.908,.508),(.796,.472),(.736,.377),(.691,.314),(.644,.237),(.586,.152)),
        _polygon((.359,.061),(.422,.080),(.390,.157),(.345,.238),(.280,.326),(.219,.396),(.199,.493),(.092,.508),(.031,.447),(.085,.377),(.166,.330),(.238,.254),(.299,.183)),
    ),
    "starcat-standard-pet.png": (
        _polygon((.388,.117),(.561,.101),(.581,.132),(.554,.160),(.511,.174),(.462,.169),(.413,.151)),
        _polygon((.350,.053),(.552,.043),(.598,.101),(.561,.110),(.502,.123),(.447,.133),(.388,.132),(.354,.100)),
        _polygon((.555,.103),(.697,.076),(.726,.155),(.766,.232),(.851,.290),(.968,.342),(.999,.430),(.889,.489),(.784,.417),(.720,.350),(.668,.250),(.611,.192)),
        _polygon((.279,.106),(.418,.117),(.405,.167),(.342,.237),(.311,.327),(.215,.385),(.139,.455),(.008,.432),(.037,.344),(.130,.291),(.206,.245),(.272,.168)),
    ),
}

# Garment pivots and hems were marked on the coat, skirt or dress panels.
# The starcat's split robe leaves the visible legs outside the cloth regions.
_CLOTH_MATERIALS = {
    "blue-whale-pet.png": (
        ((.409,.682),(.257,.803),_polygon((.285,.682),(.492,.684),(.493,.849),(.159,.832),(.188,.762))),
        ((.603,.682),(.748,.811),_polygon((.510,.681),(.714,.674),(.803,.737),(.863,.824),(.510,.849))),
        ((.591,.540),(.703,.759),_polygon((.546,.533),(.627,.518),(.744,.735),(.746,.778),(.664,.775),(.600,.665))),
    ),
    "deepseek-standard-pet.png": (
        ((.407,.467),(.178,.716),_polygon((.261,.453),(.498,.455),(.507,.755),(.340,.756),(.142,.726),(.009,.611),(.114,.506))),
        ((.598,.466),(.819,.706),_polygon((.514,.454),(.744,.450),(.877,.510),(.942,.607),(.838,.720),(.654,.749),(.513,.755))),
        ((.500,.344),(.502,.555),_polygon((.356,.329),(.629,.332),(.677,.480),(.614,.548),(.476,.574),(.351,.548),(.314,.480))),
    ),
    "gpt-standard-pet.png": (
        ((.419,.464),(.214,.801),_polygon((.310,.445),(.488,.476),(.492,.737),(.392,.860),(.308,.958),(.033,.971),(.023,.721),(.171,.631))),
        ((.575,.453),(.748,.852),_polygon((.512,.450),(.696,.453),(.837,.593),(.973,.739),(.888,.909),(.983,.953),(.568,.971),(.503,.734))),
        ((.501,.431),(.572,.755),_polygon((.463,.422),(.602,.435),(.714,.697),(.677,.837),(.564,.862),(.488,.681))),
    ),
    "claude-standard-pet.png": (
        ((.411,.416),(.192,.785),_polygon((.335,.398),(.495,.412),(.508,.855),(.256,.864),(.034,.832),(.016,.770),(.122,.645),(.247,.514))),
        ((.616,.418),(.821,.790),_polygon((.511,.415),(.704,.415),(.797,.529),(.889,.668),(.984,.792),(.892,.851),(.523,.869))),
        ((.551,.327),(.607,.565),_polygon((.514,.323),(.582,.322),(.611,.477),(.652,.608),(.575,.603),(.540,.475))),
    ),
    "starcat-standard-pet.png": (
        ((.362,.366),(.144,.626),_polygon((.255,.358),(.452,.362),(.425,.459),(.309,.528),(.227,.598),(.130,.670),(.073,.687),(.113,.507))),
        ((.615,.363),(.854,.633),_polygon((.548,.362),(.741,.347),(.860,.476),(.928,.590),(.929,.693),(.852,.701),(.751,.588),(.669,.540),(.628,.470))),
        ((.474,.345),(.470,.446),_polygon((.379,.338),(.556,.341),(.648,.421),(.615,.489),(.462,.482),(.356,.448))),
    ),
}

_TAIL_MATERIALS = {
    "deepseek-standard-pet.png": _polygon((.741,.695),(.835,.698),(.913,.789),(.987,.856),(.990,.940),(.865,.913),(.814,.879),(.602,.914),(.599,.863),(.709,.796)),
    "gpt-standard-pet.png": _polygon((.441,.695),(.492,.694),(.470,.760),(.417,.796),(.365,.812),(.294,.831),(.288,.879),(.356,.914),(.254,.935),(.120,.916),(.095,.869),(.113,.819),(.181,.796),(.292,.779),(.401,.745)),
    "starcat-standard-pet.png": _polygon((.314,.583),(.403,.587),(.372,.647),(.329,.675),(.359,.751),(.310,.777),(.211,.749),(.136,.688),(.145,.655),(.211,.622)),
}


def _refine(filename: str, skeleton: tuple[JointSpec, ...]) -> tuple[tuple[JointSpec, ...], tuple[SkinRegion, ...]]:
    joints = []
    for name, parent, x, y, radius in skeleton:
        if name in ("hair_l_tip", "hair_r_tip"):
            root = next(joint for joint in joints if joint[0] == parent)
            mid = f"{parent}_mid"
            joints.append((mid, parent, (root[2] + x) / 2, (root[3] + y) / 2, radius))
            parent = mid
        joints.append((name, parent, x, y, radius))

    materials = []
    for suffix, (base, tip, polygon) in zip(("r", "l", "front"), _CLOTH_MATERIALS[filename]):
        name = f"cloth_{suffix}"
        joints.extend(((name, "pelvis", *base, .095), (f"{name}_tip", name, *tip, .071)))
        materials.append(SkinRegion((name, f"{name}_tip"), polygon, .025))
    if tail := _TAIL_MATERIALS.get(filename):
        names = tuple(joint[0] for joint in joints if joint[0].startswith("tail"))
        materials.append(SkinRegion(names, tail, .020))

    face, fringe, hair_l, hair_r = _HEAD_MATERIALS[filename]
    eye_r, eye_l, mouth = _FEATURES[filename]
    face_x, face_y = _center(mouth)
    joints.append(("face", "head", face_x, face_y, .075))
    fringe_y = min(y for _, y in fringe) + .018
    fringe_x = (min(x for x, _ in fringe) + max(x for x, _ in fringe)) / 2
    tip_x, tip_y = _FRINGE_TIPS[filename]
    joints.extend((
        ("fringe", "head", fringe_x, fringe_y, .052),
        ("fringe_mid", "fringe", (fringe_x + tip_x) / 2, (fringe_y + tip_y) / 2, .047),
        ("fringe_tip", "fringe_mid", tip_x, tip_y, .030),
    ))
    materials.extend((
        SkinRegion(("hair_l", "hair_l_mid", "hair_l_tip"), hair_l, .013),
        SkinRegion(("hair_r", "hair_r_mid", "hair_r_tip"), hair_r, .013),
        SkinRegion(("face",), face, .009),
        SkinRegion(("fringe", "fringe_mid", "fringe_tip"), fringe, .007),
    ))
    for name, bounds in (("eye_r", eye_r), ("eye_l", eye_l), ("mouth", mouth)):
        joints.append((name, "face", *_center(bounds), .026))
        materials.append(SkinRegion((name,), _rect(bounds), .012 if name.startswith("eye") else .007))

    left, top, right, bottom = mouth
    for name, x in (("smile_r", left), ("smile_l", right)):
        joints.append((name, "mouth", x, face_y, .017))
        materials.append(SkinRegion((name,), _rect((x - .008, top, x + .008, bottom)), .005))
    return tuple(joints), tuple(materials)


_REFINED = {name: _refine(name, joints) for name, joints in _SKELETONS.items()}
PET_RIGS = {name: joints for name, (joints, _) in _REFINED.items()}
PET_REGIONS = {name: regions for name, (_, regions) in _REFINED.items()}


# The Q version's wearer-right mitten and the standard figures' wearer-left
# hands give the clearest outline. The orange-haired character keeps her book.
GREETING_SIDE = {
    "blue-whale-pet.png": "r",
    "deepseek-standard-pet.png": "l",
    "gpt-standard-pet.png": "l",
    "claude-standard-pet.png": "l",
    "starcat-standard-pet.png": "l",
}
